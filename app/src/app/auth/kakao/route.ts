import { NextResponse, type NextRequest } from 'next/server';

/**
 * 카카오 로그인 시작. 위조 방지 state 를 쿠키(httpOnly, 10분)에 두고 카카오 인가 화면으로 보낸다.
 * 돌아오는 곳: /auth/callback/kakao (카카오 디벨로퍼스 › 카카오 로그인 › Redirect URI 에 같은 주소를 등록)
 * 받을 항목(닉네임 · 프로필 사진 · 이메일 등)은 카카오 디벨로퍼스 동의 항목에서 정한다.
 */
export function GET(req: NextRequest) {
  const clientId = process.env.KAKAO_REST_KEY ?? process.env.NEXT_PUBLIC_KAKAO_CLIENT_ID;
  if (!clientId) return NextResponse.redirect(new URL('/login?error=setup', req.url));
  const base = process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin;
  const state = crypto.randomUUID();
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: `${base}/auth/callback/kakao`,
    state,
  });
  const res = NextResponse.redirect(`https://kauth.kakao.com/oauth/authorize?${q}`);
  res.cookies.set('lite_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  return res;
}
