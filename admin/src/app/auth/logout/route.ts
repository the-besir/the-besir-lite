import { NextResponse, type NextRequest } from 'next/server';
import { clearToken } from '@/lib/bff';

export async function POST(req: NextRequest) {
  const res = NextResponse.json({ ok: true });
  clearToken(res, 'lite_admin');
  return res;
}

export async function GET(req: NextRequest) {
  const res = NextResponse.redirect(new URL('/login', req.url));
  clearToken(res, 'lite_admin');
  return res;
}
