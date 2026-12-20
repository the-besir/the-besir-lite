/** 바깥 API 호출 (JSON). 실패하면 상태 · 메시지를 붙여 던진다 */
export async function fetchJson<T>(
  url: string,
  init: RequestInit & { label?: string } = {},
): Promise<T> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const text = await r.text();
  let j: unknown = null;
  try {
    j = text ? JSON.parse(text) : null;
  } catch {
    j = null;
  }
  if (!r.ok) {
    const o = (j ?? {}) as Record<string, any>;
    const msg =
      o.error?.message ??
      o.error_description ??
      o.message ??
      o.msg ??
      text.slice(0, 200);
    throw new Error(`${init.label ?? 'API'} ${r.status}: ${msg}`);
  }
  return j as T;
}

export const form = (o: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(o),
});
