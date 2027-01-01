import { BadRequestException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createLocalJWKSet, importPKCS8, jwtVerify, SignJWT, type JSONWebKeySet, type JWTPayload } from 'jose';
import { env } from '../common/env';
import { AGE_RANGES, type AgeRange, type Gender } from '@lite/shared';
import { fetchJson, form } from '../common/http';

/** 소셜 로그인 공급자에서 받은 프로필 */
export interface SocialProfile {
  provider: 'kakao' | 'naver' | 'apple';
  id: string;
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
  phone: string | null;
  gender: Gender | null;
  ageRange: AgeRange | null;
  /** 간편가입 동의 화면에서 동의한 약관 태그 (service_terms · privacy · third_party · user_age_check). 조회 못 하면 없음 */
  agreedTerms?: string[];
}

/** 성별: 네이버 M · F · U, 카카오 male · female */
export function genderOf(v?: string | null): Gender | null {
  const g = (v ?? '').trim().toLowerCase();
  return g === 'm' || g === 'male' ? 'M' : g === 'f' || g === 'female' ? 'F' : null;
}

/** 연령대: 네이버 "20-29", 카카오 "20~29" · "1~9" · "90~" → AGE_RANGES */
export function ageRangeOf(v?: string | null): AgeRange | null {
  const m = /^(\d{1,2})\s*[-~]/.exec((v ?? '').trim());
  if (!m) return null;
  const lo = Number(m[1]);
  if (lo < 20) return '10-19';
  if (lo >= 70) return '70-';
  const k = `${Math.floor(lo / 10) * 10}-${Math.floor(lo / 10) * 10 + 9}` as AgeRange;
  return (AGE_RANGES as readonly string[]).includes(k) ? k : null;
}

/** 휴대폰 번호를 010-1234-5678 로 (+82 · 하이픈 없는 것 포함). 못 읽으면 다듬기만 */
export function phoneOf(v?: string | null): string | null {
  if (!v?.trim()) return null;
  let d = v.replace(/[^\d+]/g, '');
  if (d.startsWith('+82')) d = '0' + d.slice(3).replace(/^0/, '');
  d = d.replace(/\D/g, '');
  const m = /^(01\d)(\d{3,4})(\d{4})$/.exec(d);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : v.trim();
}

/** 카카오 /v2/user/me 응답 (쓰는 것만) */
export interface KakaoMe {
  id: number;
  kakao_account?: {
    email?: string;
    is_email_valid?: boolean;
    is_email_verified?: boolean;
    phone_number?: string;
    name?: string;
    gender?: string;
    age_range?: string;
    profile?: { nickname?: string; profile_image_url?: string; is_default_image?: boolean };
  };
  properties?: { nickname?: string; profile_image?: string };
}

/** 카카오 전화번호 "+82 10-1234-5678" → "010-1234-5678" */
export const kakaoPhone = (v?: string) => phoneOf(v);

/** 카카오 응답 → 프로필. 이메일은 카카오가 유효 · 인증됐다고 한 것만 쓴다 */
export function kakaoToProfile(me: KakaoMe): SocialProfile {
  const a = me.kakao_account ?? {};
  const okEmail = a.email && a.is_email_valid !== false && a.is_email_verified !== false;
  const img = a.profile?.is_default_image ? null : (a.profile?.profile_image_url ?? me.properties?.profile_image ?? null);
  return {
    provider: 'kakao',
    id: String(me.id),
    name: a.name ?? a.profile?.nickname ?? me.properties?.nickname ?? null,
    email: okEmail ? a.email!.toLowerCase() : null,
    avatarUrl: img,
    phone: kakaoPhone(a.phone_number),
    gender: genderOf(a.gender),
    ageRange: ageRangeOf(a.age_range),
  };
}

/** 카카오: 인가 코드 → 토큰 → /v2/user/me. 받을 항목(닉네임 · 이메일 등)은 카카오 디벨로퍼스 동의 항목에서 정한다 */
export async function kakaoProfile(code: string, redirectUri: string): Promise<SocialProfile> {
  const clientId = env('KAKAO_REST_KEY');
  if (!clientId) throw new ServiceUnavailableException('카카오 로그인이 설정되지 않았어요 (KAKAO_REST_KEY).');
  const secret = env('KAKAO_CLIENT_SECRET');
  const tk = await fetchJson<{ access_token: string }>('https://kauth.kakao.com/oauth/token', {
    ...form({
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code,
      ...(secret ? { client_secret: secret } : {}),
    }),
    label: '카카오',
  }).catch((e: Error) => {
    throw new BadRequestException(`카카오 로그인에 실패했어요. ${e.message}`);
  });
  const me = await fetchJson<KakaoMe>('https://kapi.kakao.com/v2/user/me', {
    headers: { authorization: `Bearer ${tk.access_token}` },
    label: '카카오',
  }).catch((e: Error) => {
    throw new BadRequestException(`카카오 사용자 정보를 받지 못했어요. ${e.message}`);
  });
  const agreedTerms = await kakaoAgreedTerms(tk.access_token);
  return { ...kakaoToProfile(me), ...(agreedTerms ? { agreedTerms } : {}) };
}

/**
 * 앱(iOS · 안드로이드)에서 카카오톡으로 로그인하고 받은 액세스 토큰으로 사장님을 찾는다 (2027-01-01).
 * 다른 카카오 앱에서 받은 토큰을 넘겨 남의 계정으로 들어오지 못하게, 토큰이 우리 카카오 앱(KAKAO_APP_ID) 것인지 먼저 본다.
 */
const KAKAO_APP_ID_DEFAULT = '1704462';

export async function kakaoProfileFromToken(accessToken: string): Promise<SocialProfile> {
  // 카카오 디벨로퍼스 "더비서" 앱 (REST 키 · 네이티브 앱 키가 이 앱). 비밀이 아니라 기본값으로 둔다
  const appId = env('KAKAO_APP_ID') || KAKAO_APP_ID_DEFAULT;
  const auth = { authorization: `Bearer ${accessToken}` };
  const info = await fetchJson<{ id: number; app_id: number }>('https://kapi.kakao.com/v1/user/access_token_info', {
    headers: auth,
    label: '카카오',
  }).catch((e: Error) => {
    throw new BadRequestException(`카카오 로그인에 실패했어요. ${e.message}`);
  });
  if (String(info.app_id) !== appId.trim()) throw new UnauthorizedException('다른 앱의 카카오 로그인이에요.');
  const me = await fetchJson<KakaoMe>('https://kapi.kakao.com/v2/user/me', { headers: auth, label: '카카오' }).catch((e: Error) => {
    throw new BadRequestException(`카카오 사용자 정보를 받지 못했어요. ${e.message}`);
  });
  const agreedTerms = await kakaoAgreedTerms(accessToken);
  return { ...kakaoToProfile(me), ...(agreedTerms ? { agreedTerms } : {}) };
}

/**
 * 동의한 약관 태그 목록에서 태그만 뽑는다. 응답 모양이 달라도 읽는다:
 * 카카오 v2 { service_terms: [{ tag, agreed }] }, 카카오 v1 { allowed_service_terms: [{ tag }] },
 * 네이버 { agreementInfos: [{ termCode }] }. agreed 가 false 인 것은 뺀다
 */
export function agreedTagsOf(body: unknown): string[] {
  const o = (body ?? {}) as Record<string, unknown>;
  const list = [o.service_terms, o.allowed_service_terms, o.agreementInfos, o.agreements].find(Array.isArray) as
    | Record<string, unknown>[]
    | undefined;
  if (!list) return [];
  const tags = list
    .filter((t) => t && t.agreed !== false)
    .map((t) => t.tag ?? t.termCode ?? t.term_code ?? t.code)
    .filter((t): t is string => typeof t === 'string' && !!t.trim())
    .map((t) => t.trim());
  return [...new Set(tags)];
}

/** 카카오 간편가입: 동의한 약관 태그. 실패하면 null (로그인은 막지 않는다) */
export async function kakaoAgreedTerms(accessToken: string): Promise<string[] | null> {
  try {
    const r = await fetchJson<unknown>('https://kapi.kakao.com/v2/user/service_terms', {
      headers: { authorization: `Bearer ${accessToken}` },
      label: '카카오 약관',
    });
    return agreedTagsOf(r);
  } catch {
    return null;
  }
}

/** 네이버 약관 동의: 동의한 약관 코드. 실패하면 null (로그인은 막지 않는다) */
export async function naverAgreedTerms(accessToken: string): Promise<string[] | null> {
  try {
    const r = await fetchJson<unknown>('https://openapi.naver.com/v1/nid/agreement', {
      headers: { authorization: `Bearer ${accessToken}` },
      label: '네이버 약관',
    });
    return agreedTagsOf(r);
  } catch {
    return null;
  }
}

/**
 * 탈퇴할 때 카카오 앱 연결을 끊는다 (어드민 키 KAKAO_ADMIN_KEY 가 있을 때만).
 * 실패해도 탈퇴는 그대로 진행한다: 결과만 돌려준다.
 */
export async function kakaoUnlink(kakaoId: string): Promise<'ok' | 'skip' | 'fail'> {
  const key = env('KAKAO_ADMIN_KEY');
  if (!key) return 'skip';
  try {
    await fetchJson('https://kapi.kakao.com/v1/user/unlink', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `KakaoAK ${key}` },
      body: new URLSearchParams({ target_id_type: 'user_id', target_id: kakaoId }),
      label: '카카오',
    });
    return 'ok';
  } catch {
    return 'fail';
  }
}

/** 네이버 로그인: 인가 코드 → 토큰 → /v1/nid/me */
export async function naverProfile(code: string, state: string | undefined): Promise<SocialProfile> {
  const id = env('NAVER_LOGIN_CLIENT_ID') ?? env('NAVER_CLIENT_ID');
  const secret = env('NAVER_LOGIN_CLIENT_SECRET') ?? env('NAVER_CLIENT_SECRET');
  if (!id || !secret)
    throw new ServiceUnavailableException('네이버 로그인이 설정되지 않았어요 (NAVER_LOGIN_CLIENT_ID).');
  const qs = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: id,
    client_secret: secret,
    code,
    state: state ?? 'lite',
  });
  const tk = await fetchJson<{ access_token?: string; error_description?: string }>(
    `https://nid.naver.com/oauth2.0/token?${qs}`,
    { label: '네이버' },
  );
  if (!tk.access_token) throw new BadRequestException(`네이버 로그인에 실패했어요. ${tk.error_description ?? ''}`);
  const me = await fetchJson<{
    response?: {
      id: string;
      email?: string;
      name?: string;
      nickname?: string;
      profile_image?: string;
      mobile?: string;
      gender?: string;
      age?: string;
    };
  }>('https://openapi.naver.com/v1/nid/me', {
    headers: { authorization: `Bearer ${tk.access_token}` },
    label: '네이버',
  });
  const r = me.response;
  if (!r?.id) throw new BadRequestException('네이버 프로필을 받지 못했어요.');
  const agreedTerms = await naverAgreedTerms(tk.access_token);
  return {
    ...(agreedTerms ? { agreedTerms } : {}),
    provider: 'naver',
    id: r.id,
    name: r.name ?? r.nickname ?? null,
    email: r.email?.trim().toLowerCase() || null,
    avatarUrl: r.profile_image ?? null,
    phone: phoneOf(r.mobile),
    gender: genderOf(r.gender),
    ageRange: ageRangeOf(r.age),
  };
}

// ───────── 애플

export const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = 'https://appleid.apple.com/auth/keys';
const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
const JWKS_TTL = 6 * 3600_000;
const JWKS_MIN_REFRESH = 60_000;

let jwksCache: { at: number; keys: JSONWebKeySet } | null = null;

/** 애플 공개키 (6시간 캐시). force 면 1분에 한 번까지 새로 받는다 (애플이 키를 돌렸을 때) */
async function appleKeys(force = false): Promise<JSONWebKeySet> {
  const age = jwksCache ? Date.now() - jwksCache.at : Infinity;
  if (jwksCache && age < (force ? JWKS_MIN_REFRESH : JWKS_TTL)) return jwksCache.keys;
  const keys = await fetchJson<JSONWebKeySet>(APPLE_KEYS_URL, { label: '애플 키' });
  if (!Array.isArray(keys?.keys)) throw new Error('애플 키 모양이 달라요');
  jwksCache = { at: Date.now(), keys };
  return keys;
}

/** 시험용: 공개키 캐시 비우기 */
export function resetAppleKeyCache() {
  jwksCache = null;
}

/** APPLE_CLIENT_ID: 쉼표로 여러 개 (웹 Services ID, iOS 번들 ID). 첫 번째가 웹 로그인 코드 교환용 */
export function appleAudiences(): string[] {
  return (env('APPLE_CLIENT_ID') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface AppleClaims extends JWTPayload {
  sub: string;
  email?: string;
  email_verified?: boolean | string;
  is_private_email?: boolean | string;
}

/** 애플 id_token 검증: RS256 서명(애플 공개키) · iss · aud · exp. 틀리면 401 */
export async function verifyAppleIdToken(idToken: string, audiences: string[]): Promise<AppleClaims> {
  if (!audiences.length) throw new ServiceUnavailableException('애플 로그인이 설정되지 않았어요 (APPLE_CLIENT_ID).');
  const verify = async (force: boolean) =>
    jwtVerify(idToken, createLocalJWKSet(await appleKeys(force)), {
      issuer: APPLE_ISSUER,
      audience: audiences,
      algorithms: ['RS256'],
      clockTolerance: 60,
    });
  try {
    let r;
    try {
      r = await verify(false);
    } catch (e) {
      // 애플이 키를 돌렸으면 새 키로 한 번 더
      if ((e as { code?: string }).code !== 'ERR_JWKS_NO_MATCHING_KEY') throw e;
      r = await verify(true);
    }
    const p = r.payload as AppleClaims;
    if (!p.sub) throw new Error('sub 없음');
    return p;
  } catch (e) {
    throw new UnauthorizedException(`애플 로그인 확인에 실패했어요. ${(e as Error).message}`);
  }
}

/** 코드 교환용 client_secret (ES256, 5분) */
async function appleClientSecret(clientId: string) {
  const team = env('APPLE_TEAM_ID');
  const kid = env('APPLE_KEY_ID');
  const pem = env('APPLE_PRIVATE_KEY');
  if (!team || !kid || !pem)
    throw new ServiceUnavailableException(
      '애플 로그인이 설정되지 않았어요 (APPLE_TEAM_ID · APPLE_KEY_ID · APPLE_PRIVATE_KEY).',
    );
  const text = pem.includes('BEGIN') ? pem.replace(/\\n/g, '\n') : Buffer.from(pem, 'base64').toString('utf8');
  const key = await importPKCS8(text, 'ES256');
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid })
    .setIssuer(team)
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .setAudience(APPLE_ISSUER)
    .setSubject(clientId)
    .sign(key);
}

/** 처음 로그인 때만 애플이 form 으로 주는 user: {"name":{"firstName","lastName"},"email"} */
export function appleUserName(user: unknown): string | null {
  let u = user;
  if (typeof u === 'string') {
    try {
      u = JSON.parse(u);
    } catch {
      return null;
    }
  }
  const n = (u as { name?: { firstName?: string; lastName?: string } } | null)?.name;
  const first = n?.firstName?.trim() ?? '';
  const last = n?.lastName?.trim() ?? '';
  if (!first && !last) return null;
  // 한글 이름은 성+이름 붙여서, 영문은 이름 성
  const latin = /^[ -~]*$/.test(first + last);
  return (latin ? `${first} ${last}` : `${last}${first}`).trim().slice(0, 40);
}

/**
 * 애플 로그인. id_token 이 오면 그걸 검증하고, 없으면 code 를 토큰으로 바꿔 받은 id_token 을 검증한다.
 * 검증 없이 id_token 을 믿으면 아무나 남의 계정으로 들어올 수 있다.
 */
export async function appleProfile(d: {
  code?: string | null;
  idToken?: string | null;
  user?: unknown;
  redirectUri: string;
}): Promise<SocialProfile> {
  const auds = appleAudiences();
  if (!auds.length) throw new ServiceUnavailableException('애플 로그인이 설정되지 않았어요 (APPLE_CLIENT_ID).');
  let idToken = d.idToken ?? null;
  if (!idToken) {
    if (!d.code) throw new BadRequestException('애플 로그인 코드가 없어요.');
    const clientId = auds[0];
    const tk = await fetchJson<{ id_token?: string }>(APPLE_TOKEN_URL, {
      ...form({
        client_id: clientId,
        client_secret: await appleClientSecret(clientId),
        code: d.code,
        grant_type: 'authorization_code',
        ...(d.redirectUri ? { redirect_uri: d.redirectUri } : {}),
      }),
      label: '애플',
    }).catch((e: Error) => {
      throw new BadRequestException(`애플 로그인에 실패했어요. ${e.message}`);
    });
    if (!tk.id_token) throw new BadRequestException('애플 로그인 토큰을 받지 못했어요.');
    idToken = tk.id_token;
  }
  const c = await verifyAppleIdToken(idToken, auds);
  return {
    provider: 'apple',
    id: c.sub,
    name: appleUserName(d.user),
    // 애플이 확인한 이메일만 (계정 합치기에 쓴다)
    email: c.email && (c.email_verified === true || c.email_verified === 'true') ? c.email.toLowerCase() : null,
    avatarUrl: null,
    phone: null,
    gender: null,
    ageRange: null,
  };
}
