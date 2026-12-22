import { NextResponse, type NextRequest } from 'next/server';
import { serverBase, setToken } from '@/lib/bff';

/** 심사용 아이디 · 비밀번호 로그인 (server REVIEW_LOGIN_ID · REVIEW_LOGIN_PASSWORD 가 있을 때만) */
export async function POST(req: NextRequest) {
  const form = await req.formData();
  const r = await fetch(`${serverBase()}/api/v1/auth/password-login`, {
    method: 'POST',
    // 앱인지 웹인지 서버가 알도록 (앱스토어 심사 계정 · 토스 심사 계정 구분)
    headers: { 'content-type': 'application/json', 'x-client-ua': req.headers.get('user-agent') ?? '' },
    body: JSON.stringify({ id: String(form.get('id') ?? ''), password: String(form.get('password') ?? '') }),
  }).catch(() => null);
  if (!r?.ok) return NextResponse.redirect(new URL(`/login?error=${r?.status === 403 ? 'password-off' : 'password'}&id=1`, req.url), 303);
  const j = (await r.json()) as { token: string };
  const res = NextResponse.redirect(new URL('/', req.url), 303);
  setToken(res, 'lite_token', j.token);
  return res;
}
