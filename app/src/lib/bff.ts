/**
 * 서버 API 중계(BFF). 화면과 server 는 주소가 달라 토큰을 화면 쪽 httpOnly 쿠키(lite_token)에 두고,
 * 여기서 Authorization 헤더로 바꿔 server /api/v1/* 를 부른다. 브라우저 자바스크립트는 토큰을 볼 수 없다.
 * app · admin 이 같은 파일을 쓴다(쿠키 이름만 다름).
 */
import { NextResponse, type NextRequest } from 'next/server';

export const serverBase = () => (process.env.SERVER_URL ?? 'http://localhost:16080').replace(/\/$/, '');
const MAX_AGE = 60 * 60 * 24 * 30;

export function setToken(res: NextResponse, cookie: string, token: string) {
  res.cookies.set(cookie, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: MAX_AGE });
}

export function clearToken(res: NextResponse, cookie: string) {
  res.cookies.delete(cookie);
}

export function createProxy(cookie: string) {
  return async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
    const { path } = await ctx.params;
    const url = `${serverBase()}/api/v1/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`;
    const h: Record<string, string> = {};
    for (const k of ['content-type', 'user-agent', 'x-forwarded-for', 'accept']) {
      const v = req.headers.get(k);
      if (v) h[k] = v;
    }
    const token = req.cookies.get(cookie)?.value;
    if (token) h.authorization = `Bearer ${token}`;
    let r: Response;
    try {
      r = await fetch(url, {
        method: req.method,
        headers: h,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer(),
        redirect: 'manual',
        cache: 'no-store',
      });
    } catch {
      return NextResponse.json({ statusCode: 502, message: '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요' }, { status: 502 });
    }
    // OAuth 시작처럼 server 가 다른 곳으로 보내면 그대로 따라간다
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) return NextResponse.redirect(r.headers.get('location')!);
    const res = new NextResponse(r.status === 204 ? null : await r.arrayBuffer(), {
      status: r.status,
      headers: { 'content-type': r.headers.get('content-type') ?? 'application/json' },
    });
    if (r.status === 401) clearToken(res, cookie);
    return res;
  };
}
