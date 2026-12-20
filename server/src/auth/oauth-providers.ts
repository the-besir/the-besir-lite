import { BadRequestException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createLocalJWKSet, importPKCS8, jwtVerify, SignJWT, type JSONWebKeySet, type JWTPayload } from 'jose';
import { env } from '../common/env';
import { fetchJson, form } from '../common/http';

/** 소셜 로그인 공급자에서 받은 프로필 */
export interface SocialProfile {
  provider: 'kakao' | 'naver' | 'apple';
  id: string;
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
  phone: string | null;
}

/** 카카오: 인가 코드 → 토큰 → /v2/user/me */
export async function kakaoProfile(code: string, redirectUri: string): Promise<SocialProfile> {
  const clientId = env('KAKAO_REST_KEY');
  if (!clientId) throw new ServiceUnavailableException('카카오 로그인이 설정되지 않았어요 (KAKAO_REST_KEY).');
  const tk = await fetchJson<{ access_token: string }>('https://kauth.kakao.com/oauth/token', {
    ...form({
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code,
      ...(env('KAKAO_CLIENT_SECRET') ? { client_secret: env('KAKAO_CLIENT_SECRET')! } : {}),
    }),
    label: '카카오',
  }).catch((e: Error) => {
    throw new BadRequestException(`카카오 로그인에 실패했어요. ${e.message}`);
  });
  const me = await fetchJson<{
    id: number;
    kakao_account?: {
      email?: string;
      phone_number?: string;
      profile?: { nickname?: string; profile_image_url?: string };
    };
  }>('https://kapi.kakao.com/v2/user/me', {
    headers: { authorization: `Bearer ${tk.access_token}` },
    label: '카카오',
  });
  const a = me.kakao_account ?? {};
  return {
    provider: 'kakao',
    id: String(me.id),
    name: a.profile?.nickname ?? null,
    email: a.email ?? null,
    avatarUrl: a.profile?.profile_image_url ?? null,
    phone: a.phone_number ?? null,
  };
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
    };
  }>('https://openapi.naver.com/v1/nid/me', {
    headers: { authorization: `Bearer ${tk.access_token}` },
    label: '네이버',
  });
  const r = me.response;
  if (!r?.id) throw new BadRequestException('네이버 프로필을 받지 못했어요.');
  return {
    provider: 'naver',
    id: r.id,
    name: r.name ?? r.nickname ?? null,
    email: r.email ?? null,
    avatarUrl: r.profile_image ?? null,
    phone: r.mobile ?? null,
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
    email: c.email ?? null,
    avatarUrl: null,
    phone: null,
  };
}
