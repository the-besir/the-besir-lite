import { NextResponse, type NextRequest } from 'next/server';
import { serverBase } from '@/lib/bff';

/**
 * 토스 브랜드페이 redirectUrl. 결제수단을 등록하면 SDK 가 이 주소를 (쿠키와 함께) GET 으로 부른다:
 *   ?code=...&customerKey=...
 * 서버가 code 로 토큰을 받아 보관하고(브라우저엔 안 돌려줌), 여기는 200 만 돌려준다.
 * customerKey 가 로그인한 사람 것인지는 서버가 본다.
 */
export async function GET(req: NextRequest) {
  const token = req.cookies.get('lite_token')?.value;
  const code = req.nextUrl.searchParams.get('code');
  const customerKey = req.nextUrl.searchParams.get('customerKey');
  if (!token) return NextResponse.json({ message: '로그인이 필요해요' }, { status: 401 });
  if (!code || !customerKey) return NextResponse.json({ message: '잘못된 요청이에요' }, { status: 400 });
  const r = await fetch(`${serverBase()}/api/v1/billing/brandpay/auth`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ code, customerKey }),
    cache: 'no-store',
  }).catch(() => null);
  if (!r) return NextResponse.json({ message: '서버에 연결하지 못했어요' }, { status: 502 });
  if (!r.ok) return NextResponse.json(await r.json().catch(() => ({ message: '등록하지 못했어요' })), { status: r.status });
  return new NextResponse(null, { status: 200 });
}
