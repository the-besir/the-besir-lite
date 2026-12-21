import { NextResponse, type NextRequest } from 'next/server';

/** 로그인하지 않았으면 로그인 화면으로 */
export function proxy(req: NextRequest) {
  if (req.cookies.get('lite_token')) return NextResponse.next();
  return NextResponse.redirect(new URL('/login', req.url));
}

export const config = {
  matcher: ['/((?!login|auth|api|billing/brandpay|_next|favicon|icon|apple-touch-icon|apple-icon|manifest|terms|privacy|refund|third-party).*)'],
};
