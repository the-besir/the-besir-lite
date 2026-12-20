import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet, type JWTPayload } from 'jose';
import { env } from '../common/env';
import { fetchJson, form } from '../common/http';

/**
 * 구글 로그인 (운영자 콘솔 전용).
 * 인가 코드 → 토큰(id_token) → 구글 공개키로 서명 · iss · aud · exp 확인 → 이메일 확인된 계정만.
 */
export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const JWKS_TTL = 6 * 3600_000;
const JWKS_MIN_REFRESH = 60_000;

let jwksCache: { at: number; keys: JSONWebKeySet } | null = null;

async function googleKeys(force = false): Promise<JSONWebKeySet> {
  const age = jwksCache ? Date.now() - jwksCache.at : Infinity;
  if (jwksCache && age < (force ? JWKS_MIN_REFRESH : JWKS_TTL)) return jwksCache.keys;
  const keys = await fetchJson<JSONWebKeySet>(GOOGLE_KEYS_URL, { label: '구글 키' });
  if (!Array.isArray(keys?.keys)) throw new Error('구글 키 모양이 달라요');
  jwksCache = { at: Date.now(), keys };
  return keys;
}

/** 시험용 */
export function resetGoogleKeyCache() {
  jwksCache = null;
}

export interface GoogleClaims extends JWTPayload {
  sub: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  picture?: string;
  /** 구글 워크스페이스 도메인 */
  hd?: string;
}

export interface GoogleProfile {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  hd: string | null;
}

export async function verifyGoogleIdToken(idToken: string, clientId: string): Promise<GoogleProfile> {
  const verify = async (force: boolean) =>
    jwtVerify(idToken, createLocalJWKSet(await googleKeys(force)), {
      issuer: GOOGLE_ISSUERS,
      audience: clientId,
      algorithms: ['RS256'],
      clockTolerance: 60,
    });
  try {
    let r;
    try {
      r = await verify(false);
    } catch (e) {
      if ((e as { code?: string }).code !== 'ERR_JWKS_NO_MATCHING_KEY') throw e;
      r = await verify(true);
    }
    const p = r.payload as GoogleClaims;
    if (!p.sub) throw new Error('sub 없음');
    if (!p.email || !(p.email_verified === true || p.email_verified === 'true')) throw new Error('확인된 이메일이 없어요');
    return { id: p.sub, email: p.email.toLowerCase(), name: p.name ?? null, avatarUrl: p.picture ?? null, hd: p.hd ?? null };
  } catch (e) {
    throw new UnauthorizedException(`구글 로그인 확인에 실패했어요. ${(e as Error).message}`);
  }
}

/** 인가 코드 → id_token → 확인된 프로필 */
export async function googleProfile(code: string, redirectUri: string): Promise<GoogleProfile> {
  const clientId = env('GOOGLE_CLIENT_ID');
  const secret = env('GOOGLE_CLIENT_SECRET');
  if (!clientId || !secret) throw new ServiceUnavailableException('구글 로그인이 설정되지 않았어요 (GOOGLE_CLIENT_ID · GOOGLE_CLIENT_SECRET).');
  const tk = await fetchJson<{ id_token?: string }>(GOOGLE_TOKEN_URL, {
    ...form({ grant_type: 'authorization_code', code, client_id: clientId, client_secret: secret, redirect_uri: redirectUri }),
    label: '구글 토큰',
  }).catch((e: Error) => {
    throw new UnauthorizedException(`구글 로그인 코드를 확인하지 못했어요. ${e.message}`);
  });
  if (!tk.id_token) throw new UnauthorizedException('구글이 로그인 정보를 주지 않았어요.');
  return verifyGoogleIdToken(tk.id_token, clientId);
}

const list = (v: string | null | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

/**
 * 처음 들어오는 구글 계정을 운영자로 만들어도 되는지.
 * ADMIN_EMAILS(이메일 목록) 또는 ADMIN_EMAIL_DOMAINS(회사 도메인). 도메인은 구글 워크스페이스 hd 와도 맞아야 한다.
 */
export function operatorAllowed(p: Pick<GoogleProfile, 'email' | 'hd'>): boolean {
  const email = p.email.toLowerCase();
  if (list(env('ADMIN_EMAILS')).includes(email)) return true;
  const domain = email.split('@')[1] ?? '';
  return list(env('ADMIN_EMAIL_DOMAINS')).some((d) => d === domain && (p.hd ?? '').toLowerCase() === d);
}
