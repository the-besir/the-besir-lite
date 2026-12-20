import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

export const randomToken = (n = 32) => randomBytes(n).toString('base64url');

export const sha256 = (v: string) =>
  createHash('sha256').update(v).digest('hex');

const ENC_PREFIX = 'enc:v1:';

function dataKey(): Buffer {
  const k = Buffer.from(process.env.DATA_ENCRYPTION_KEY ?? '', 'base64');
  if (k.length !== 32) {
    throw new Error('DATA_ENCRYPTION_KEY 는 32바이트 base64 여야 한다.');
  }
  return k;
}

/** 비번 · 토큰 · 세션 암호화. AES-256-GCM, 형식: enc:v1:<iv>.<tag>.<본문> */
export function encryptField(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', dataKey(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `${ENC_PREFIX}${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${body.toString('base64')}`;
}

export function decryptField(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!value.startsWith(ENC_PREFIX)) return value;
  const [iv, tag, body] = value.slice(ENC_PREFIX.length).split('.');
  const d = createDecipheriv(
    'aes-256-gcm',
    dataKey(),
    Buffer.from(iv, 'base64'),
  );
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    d.update(Buffer.from(body, 'base64')),
    d.final(),
  ]).toString('utf8');
}

/** 풀 수 없으면 null (키가 바뀌었거나 깨짐). 로그만 남긴다 */
export function tryDecrypt(value: string | null | undefined): string | null {
  try {
    return decryptField(value);
  } catch (e) {
    console.warn(`[crypto] 복호화 실패: ${(e as Error).message}`);
    return null;
  }
}

export function encryptJson(v: unknown): string {
  return encryptField(JSON.stringify(v));
}

export function decryptJson<T>(value: string | null | undefined): T | null {
  const s = tryDecrypt(value);
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}
