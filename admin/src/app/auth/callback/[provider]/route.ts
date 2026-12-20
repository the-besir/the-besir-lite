import { NextResponse, type NextRequest } from 'next/server';
import { serverBase, setToken } from '@/lib/bff';

/**
 * 소셜 로그인에서 돌아오는 곳. 카카오 · 네이버는 GET ?code=, 애플은 form_post(POST).
 * server 가 코드를 토큰으로 바꾸고 사장님을 찾거나 만든다. 처음이면 매장 등록(/onboarding)으로.
 */
async function finish(req: NextRequest, provider: string, code: string | null, state: string | null) {
  const back = (q: string) => NextResponse.redirect(new URL(`/login?error=${q}`, req.url), 303);
  if (!code) return back('cancel');
  if (provider === 'naver' && state !== req.cookies.get('lite_oauth_state')?.value) return back('state');
  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin}/auth/callback/${provider}`;
  const r = await fetch(`${serverBase()}/api/v1/auth/oauth/${provider}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, redirectUri, state }),
  }).catch(() => null);
  if (!r?.ok) return back('server');
  const j = (await r.json()) as { token: string; me: { role: string } };
  if (j.me.role !== 'OPERATOR') return back('role');
  const res = NextResponse.redirect(new URL('/', req.url), 303);
  setToken(res, 'lite_admin', j.token);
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
  return finish(req, provider, f.get('code') as string | null, f.get('state') as string | null);
}
