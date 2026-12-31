import { NextResponse, type NextRequest } from 'next/server';
import { serverBase, setToken } from '@/lib/bff';

/**
 * 소셜 로그인에서 돌아오는 곳. 카카오 · 네이버는 GET ?code=, 애플은 form_post(POST).
 * 앱(iOS · 안드로이드)은 카카오톡으로 로그인한 뒤 access_token 과 시작할 때의 state 를 POST 로 넘긴다.
 * server 가 코드를 토큰으로 바꾸고 사장님을 찾거나 만든다. 처음이면 매장 등록(/onboarding)으로.
 */
/** extra: 애플 form_post 의 id_token · user(처음 로그인 때만 이름이 온다), 앱에서 카카오톡으로 로그인한 access_token */
async function finish(req: NextRequest, provider: string, code: string | null, state: string | null, extra: { idToken?: string; user?: string; accessToken?: string } = {}) {
  const back = (q: string) => NextResponse.redirect(new URL(`/login?error=${q}`, req.url), 303);
  if (!code && !extra.idToken && !extra.accessToken) return back('cancel');
  // 카카오톡 앱 로그인 토큰은 카카오에서만 받는다
  if (extra.accessToken && provider !== 'kakao') return back('state');
  // 카카오 · 네이버는 시작할 때 둔 state 와 맞아야 한다 (로그인 위조 방지)
  if ((provider === 'kakao' || provider === 'naver') && (!state || state !== req.cookies.get('lite_oauth_state')?.value)) return back('state');
  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin}/auth/callback/${provider}`;
  const r = await fetch(`${serverBase()}/api/v1/auth/oauth/${provider}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: code ?? undefined, redirectUri, state, ...extra }),
  }).catch(() => null);
  if (!r?.ok) return back(r?.status === 503 ? 'setup' : r?.status === 403 ? 'blocked' : 'server');
  const j = (await r.json()) as { token: string; isNew: boolean; me?: { profileComplete?: boolean; termsAgreed?: boolean } };
  // 이름 · 성별 · 연령대 · 연락처나 필수 약관 동의(애플 등)가 빠졌으면 가입 정보부터, 매장이 없으면 앱이 네이버 연결로 보낸다
  const next = j.me?.profileComplete === false || j.me?.termsAgreed === false ? '/signup' : '/';
  const res = NextResponse.redirect(new URL(next, req.url), 303);
  setToken(res, 'lite_token', j.token);
  res.cookies.delete('lite_oauth_state');
  return res;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  return finish(req, provider, req.nextUrl.searchParams.get('code'), req.nextUrl.searchParams.get('state'));
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const f = await req.formData();
  const s = (k: string) => (typeof f.get(k) === 'string' ? (f.get(k) as string) : undefined);
  return finish(req, provider, s('code') ?? null, s('state') ?? null, { idToken: s('id_token'), user: s('user'), accessToken: s('access_token') });
}
