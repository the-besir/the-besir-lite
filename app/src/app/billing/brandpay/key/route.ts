import { NextResponse } from 'next/server';
import { serverBase } from '@/lib/bff';

export const dynamic = 'force-dynamic';

/** 브랜드페이 클라이언트 키 (공개 키). Vercel TOSS_CLIENT_KEY → 없으면 서버(Cloudtype)의 TOSS_CLIENT_KEY */
export async function GET() {
  let clientKey = process.env.TOSS_CLIENT_KEY?.trim() || process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY?.trim() || null;
  if (!clientKey) {
    const r = await fetch(`${serverBase()}/api/v1/billing/brandpay/key`, { cache: 'no-store' }).catch(() => null);
    const j = r?.ok ? ((await r.json()) as { clientKey: string | null }) : null;
    clientKey = j?.clientKey ?? null;
  }
  return NextResponse.json({ clientKey });
}
