import { NextResponse, type NextRequest } from 'next/server';
import { serverBase, setToken } from '@/lib/bff';

/**
 * 구글에서 돌아오는 곳. 서버의 운영자 전용 로그인(/auth/operator/google)만 부른다 — 사장님 계정은 만들지 않는다.
 * 로그인할 때마다 토큰이 따로 나와서, 여러 기기 · 여러 곳에서 동시에 써도 서로 끊기지 않는다.
 */
export async function GET(req: NextRequest) {
  const back = (q: string) => {
    const r = NextResponse.redirect(new URL(`/login?error=${q}`, req.url), 303);
    r.cookies.delete('lite_admin_oauth');
    return r;
  };
  const sp = req.nextUrl.searchParams;
  const code = sp.get('code');
  if (!code) return back('cancel');
  if (!sp.get('state') || sp.get('state') !== req.cookies.get('lite_admin_oauth')?.value) return back('state');
  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin}/auth/callback/google`;
  const r = await fetch(`${serverBase()}/api/v1/auth/operator/google`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, redirectUri }),
    cache: 'no-store',
  }).catch(() => null);
  if (!r) return back('server');
  if (r.status === 403) return back('role');
  if (!r.ok) return back('server');
  const j = (await r.json()) as { token: string; me: { role: string } };
  if (j.me.role !== 'OPERATOR') return back('role');
  const res = NextResponse.redirect(new URL('/', req.url), 303);
  setToken(res, 'lite_admin', j.token);
  res.cookies.delete('lite_admin_oauth');
  return res;
}
