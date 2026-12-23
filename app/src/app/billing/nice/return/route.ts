import { NextResponse, type NextRequest } from 'next/server';
import { serverBase } from '@/lib/bff';

/**
 * 나이스 빌링 결제창 returnUrl. 카드 인증이 끝나면 나이스가 이 주소로 form POST 한다
 * (다른 사이트에서 오는 POST 라 로그인 쿠키가 없다 → 서버가 서명한 주문번호 · 나이스 서명으로 확인).
 * 서버가 빌키를 확정 · 보관하면 mallReserved 에 담아 둔 화면으로 ?card=ok 를 붙여 돌려보낸다.
 */
const FIELDS = ['authResultCode', 'authResultMsg', 'tid', 'clientId', 'orderId', 'amount', 'mallReserved', 'authToken', 'signature', 'isBill'];

const back = (req: NextRequest, next: string | null, q: Record<string, string>) => {
  const path = next && next.startsWith('/') && !next.startsWith('//') ? next : '/settings/billing';
  const u = new URL(path, process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin);
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return NextResponse.redirect(u, 303);
};

export async function POST(req: NextRequest) {
  const f = await req.formData().catch(() => null);
  if (!f) return back(req, null, { card: 'fail', msg: '잘못된 요청이에요' });
  const body: Record<string, string> = {};
  for (const k of FIELDS) {
    const v = f.get(k);
    if (typeof v === 'string') body[k] = v;
  }
  const next = body.mallReserved ?? null;
  const r = await fetch(`${serverBase()}/api/v1/billing/card/finish`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  }).catch(() => null);
  const j = (await r?.json().catch(() => null)) as { ok?: boolean; message?: string | string[] } | null;
  if (r?.ok && j?.ok) return back(req, next, { card: 'ok' });
  const m = Array.isArray(j?.message) ? j.message[0] : j?.message;
  return back(req, next, { card: 'fail', msg: (m || '카드를 등록하지 못했어요. 다시 시도해 주세요').slice(0, 200) });
}

export function GET(req: NextRequest) {
  return back(req, '/settings/billing', {});
}
