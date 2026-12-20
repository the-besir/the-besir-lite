import { NextResponse, type NextRequest } from 'next/server';
import { serverBase, setToken } from '@/lib/bff';

/** 개발용 로그인 (server AUTH_DEV=on 일 때만 동작) */
export async function POST(req: NextRequest) {
  // 운영 배포에서는 구글 로그인만
  if (process.env.NODE_ENV === 'production') return NextResponse.json({ message: '없는 주소예요' }, { status: 404 });
  const form = await req.formData();
  const r = await fetch(`${serverBase()}/api/v1/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: form.get('email'), role: 'OPERATOR' }),
  }).catch(() => null);
  if (!r?.ok) return NextResponse.redirect(new URL('/login?error=dev', req.url), 303);
  const j = (await r.json()) as { token: string; me: unknown };
  const res = NextResponse.redirect(new URL('/', req.url), 303);
  setToken(res, 'lite_admin', j.token);
  return res;
}
