import { NextResponse, type NextRequest } from 'next/server';

/** server 모드에서 로그인하지 않았으면 로그인 화면으로. 데모 모드는 그냥 연다 */
export function proxy(req: NextRequest) {
  if (process.env.NEXT_PUBLIC_API_MODE !== 'server') return NextResponse.next();
  if (req.cookies.get('lite_token')) return NextResponse.next();
  return NextResponse.redirect(new URL('/login', req.url));
}

export const config = {
  matcher: ['/((?!login|auth|api|billing/brandpay|_next|favicon|icon|apple-touch-icon|apple-icon|manifest|terms|privacy).*)'],
};
