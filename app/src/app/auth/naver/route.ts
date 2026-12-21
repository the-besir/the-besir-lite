import { NextResponse, type NextRequest } from 'next/server';

/**
 * 네이버 로그인 시작. 위조 방지 state 를 쿠키(httpOnly, 10분)에 두고 네이버 인가 화면으로 보낸다.
 * 돌아오는 곳: /auth/callback/naver (네이버 개발자센터 › 내 애플리케이션 › Callback URL 에 같은 주소를 등록)
 * 받을 항목(이름 · 성별 · 연령대 · 휴대전화번호)은 네이버 개발자센터 › 네이버 로그인 › 제공 정보에서 필수로 고른다.
 */
export function GET(req: NextRequest) {
  const clientId = process.env.NAVER_LOGIN_CLIENT_ID ?? process.env.NEXT_PUBLIC_NAVER_CLIENT_ID;
  if (!clientId) return NextResponse.redirect(new URL('/login?error=setup', req.url));
  const base = process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin;
  const state = crypto.randomUUID();
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: `${base}/auth/callback/naver`,
    state,
  });
  // 필수 정보를 빼고 동의한 사람이 다시 동의할 수 있게 (가입 정보 화면에서 다시 시도할 때)
  if (req.nextUrl.searchParams.get('reprompt') === '1') q.set('auth_type', 'reprompt');
  const res = NextResponse.redirect(`https://nid.naver.com/oauth2.0/authorize?${q}`);
  res.cookies.set('lite_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  return res;
}
