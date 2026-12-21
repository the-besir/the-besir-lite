import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';

/** 구글 로그인 시작: state 를 쿠키에 두고 구글로 보낸다 */
export function GET(req: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID ?? process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  if (!clientId) return NextResponse.redirect(new URL('/login?error=setup', req.url), 303);
  const state = randomBytes(16).toString('hex');
  const base = process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin;
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${base}/auth/callback/google`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    // 여러 구글 계정을 쓰는 사람도 고를 수 있게
    prompt: 'select_account',
    ...(process.env.GOOGLE_HD ? { hd: process.env.GOOGLE_HD } : {}),
  }).toString();
  const res = NextResponse.redirect(u, 303);
  res.cookies.set('lite_admin_oauth', state, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 600 });
  return res;
}
