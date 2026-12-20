import { NextResponse, type NextRequest } from 'next/server';
import { serverBase, setToken } from '@/lib/bff';

/** 개발용 로그인 (server AUTH_DEV=on 일 때만 동작) */
export async function POST(req: NextRequest) {
  const form = await req.formData();
  const r = await fetch(`${serverBase()}/api/v1/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: form.get('email'), name: form.get('name') || undefined }),
  }).catch(() => null);
  if (!r?.ok) return NextResponse.redirect(new URL('/login?error=dev', req.url), 303);
  const j = (await r.json()) as { token: string; me: unknown };
  const res = NextResponse.redirect(new URL('/', req.url), 303);
  setToken(res, 'lite_token', j.token);
  return res;
}
