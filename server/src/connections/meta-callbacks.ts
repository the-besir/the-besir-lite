import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Meta signed_request 읽기 (연결 해제 · 데이터 삭제 알림). "<서명>.<내용>" 둘 다 base64url,
 * 서명 = HMAC-SHA256(내용, 앱 시크릿). 맞지 않으면 null
 */
export function parseSignedRequest(signed: string | undefined, secret: string): { user_id: string; issued_at?: number } | null {
  if (!signed || !secret) return null;
  const [sig, payload] = signed.split('.', 2);
  if (!sig || !payload) return null;
  const want = createHmac('sha256', secret).update(payload).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const o = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { algorithm?: string; user_id?: unknown; issued_at?: number };
    if (o.algorithm && o.algorithm.toUpperCase() !== 'HMAC-SHA256') return null;
    if (o.user_id == null || o.user_id === '') return null;
    return { user_id: String(o.user_id), issued_at: o.issued_at };
  } catch {
    return null;
  }
}
