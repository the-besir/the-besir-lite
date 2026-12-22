import { Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { dirname, join, resolve } from 'node:path';
import { apiUrl, env } from '../common/env';

/**
 * 사진 · 영상 · 스크린샷 저장소.
 * - S3 호환(S3_ENDPOINT · S3_BUCKET · S3_ACCESS_KEY_ID · S3_SECRET_ACCESS_KEY, S3_REGION, S3_PUBLIC_URL)이 있으면 거기에
 * - 없으면 로컬 디스크(UPLOAD_DIR, 기본 ./uploads)에 두고 /uploads 로 내보낸다(개발용)
 * 인스타 · 스레드 API 는 공개 주소의 파일만 받으므로 공개 버킷이어야 한다.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  get s3() {
    const endpoint = env('S3_ENDPOINT');
    const bucket = env('S3_BUCKET');
    const key = env('S3_ACCESS_KEY_ID');
    const secret = env('S3_SECRET_ACCESS_KEY');
    if (!endpoint || !bucket || !key || !secret) return null;
    return {
      endpoint: endpoint.replace(/\/+$/, ''),
      bucket,
      key,
      secret,
      region: env('S3_REGION') ?? 'auto',
      publicUrl: (env('S3_PUBLIC_URL') ?? `${endpoint.replace(/\/+$/, '')}/${bucket}`).replace(/\/+$/, ''),
    };
  }

  static localDir() {
    return resolve(env('UPLOAD_DIR') ?? './uploads');
  }

  async put(key: string, body: Buffer, mime: string): Promise<string> {
    const s3 = this.s3;
    if (!s3) {
      const path = join(StorageService.localDir(), key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
      return `${apiUrl()}/uploads/${key}`;
    }
    const url = `${s3.endpoint}/${s3.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
    const headers = signV4('PUT', url, body, mime, s3);
    const r = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(body) });
    if (!r.ok) throw new Error(`저장소 업로드 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return `${s3.publicUrl}/${key}`;
  }

  /**
   * 브라우저가 저장소에 바로 올릴 주소 (S3 presigned PUT, 15분). 서버 · Vercel 중계를 거치지 않아 큰 영상도 올라간다.
   * 로컬 저장(개발)이면 null: 예전처럼 서버로 올린다. 버킷 CORS 에 앱 주소의 PUT 을 열어 둬야 한다.
   */
  presignPut(key: string, mime: string, expiresSec = 900): { uploadUrl: string; url: string } | null {
    const s3 = this.s3;
    if (!s3) return null;
    const url = `${s3.endpoint}/${s3.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
    return { uploadUrl: presignV4('PUT', url, mime, expiresSec, s3), url: `${s3.publicUrl}/${key}` };
  }

  /** 우리 저장소 주소인지 (서버가 받아 올 파일은 우리 것만: 아무 주소나 받지 않는다) */
  isOwnUrl(url: string): boolean {
    const bases = [`${apiUrl()}/uploads/`];
    const s3 = this.s3;
    if (s3) bases.push(`${s3.publicUrl}/`);
    return bases.some((b) => url.startsWith(b)) && !url.includes('..');
  }

  /** 우리 저장소 주소 → 파일 키 (같은 키에 다시 쓸 때). 우리 것이 아니면 null */
  keyOf(url: string): string | null {
    if (!this.isOwnUrl(url)) return null;
    const bases = [`${apiUrl()}/uploads/`];
    const s3 = this.s3;
    if (s3) bases.push(`${s3.publicUrl}/`);
    const b = bases.find((x) => url.startsWith(x));
    return b ? decodeURIComponent(url.slice(b.length).split('?')[0]) : null;
  }

  /** 공개 주소 → 내용 (AI 작업자에게 사진을 넘길 때) */
  async read(url: string): Promise<Buffer> {
    const local = `${apiUrl()}/uploads/`;
    if (url.startsWith(local)) return readFile(join(StorageService.localDir(), url.slice(local.length)));
    const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`파일을 받지 못했어요 (${r.status})`);
    return Buffer.from(await r.arrayBuffer());
  }

  /** 우리 저장소 파일 지우기 (없으면 조용히 넘어감) */
  async remove(url: string): Promise<void> {
    const key = this.keyOf(url);
    if (!key) return;
    const s3 = this.s3;
    if (!s3) {
      await unlink(join(StorageService.localDir(), key)).catch(() => undefined);
      return;
    }
    const u = `${s3.endpoint}/${s3.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
    const r = await fetch(u, { method: 'DELETE', headers: signV4('DELETE', u, Buffer.alloc(0), 'application/octet-stream', s3) });
    if (!r.ok && r.status !== 404) throw new Error(`저장소 삭제 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }

  /** 공개 주소 → 디스크 파일 (큰 영상: 메모리에 다 올리지 않고 흘려 받는다) */
  async download(url: string, path: string, timeoutMs = 10 * 60_000): Promise<void> {
    const local = `${apiUrl()}/uploads/`;
    if (url.startsWith(local)) return copyFile(join(StorageService.localDir(), url.slice(local.length)), path);
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok || !r.body) throw new Error(`파일을 받지 못했어요 (${r.status})`);
    await pipeline(Readable.fromWeb(r.body as unknown as WebReadableStream<Uint8Array>), createWriteStream(path));
  }

  /** data:image/png;base64,... → 저장 주소 */
  async putDataUrl(prefix: string, dataUrl: string): Promise<string | null> {
    const m = /^data:([\w/+.-]+);base64,(.+)$/s.exec(dataUrl);
    if (!m) return null;
    const ext = m[1].split('/')[1]?.replace('jpeg', 'jpg') ?? 'bin';
    try {
      return await this.put(`${prefix}/${Date.now()}.${ext}`, Buffer.from(m[2], 'base64'), m[1]);
    } catch (e) {
      this.logger.warn(`스크린샷 저장 실패: ${(e as Error).message}`);
      return null;
    }
  }
}

const hex = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const hmac = (k: Buffer | string, v: string) => createHmac('sha256', k).update(v).digest();

/** AWS Signature V4 (S3 PUT 한 건용, path-style) */
function signV4(
  method: string,
  url: string,
  body: Buffer,
  mime: string,
  c: { key: string; secret: string; region: string },
): Record<string, string> {
  const u = new URL(url);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const payloadHash = hex(body);
  const headers: Record<string, string> = {
    host: u.host,
    'content-type': mime,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const names = Object.keys(headers).sort();
  const canonical = [
    method,
    u.pathname,
    '',
    names.map((n) => `${n}:${headers[n]}\n`).join(''),
    names.join(';'),
    payloadHash,
  ].join('\n');
  const scope = `${day}/${c.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(canonical)].join('\n');
  const kDate = hmac(`AWS4${c.secret}`, day);
  const kSign = hmac(hmac(hmac(kDate, c.region), 's3'), 'aws4_request');
  const sig = createHmac('sha256', kSign).update(toSign).digest('hex');
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${c.key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}`,
  };
}

/** RFC 3986 (S3 서명용) */
const enc = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** AWS Signature V4 쿼리 서명 (presigned URL). content-type 도 서명에 넣어 그 형식으로만 올라가게 한다 */
export function presignV4(
  method: string,
  url: string,
  mime: string,
  expiresSec: number,
  c: { key: string; secret: string; region: string },
  now = new Date(),
): string {
  const u = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${c.region}/s3/aws4_request`;
  // mime 이 비면 host 만 서명 (AWS 예시와 같은 모양)
  const signed = mime ? 'content-type;host' : 'host';
  const hdrs = mime ? `content-type:${mime}\nhost:${u.host}\n` : `host:${u.host}\n`;
  const q: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${c.key}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSec),
    'X-Amz-SignedHeaders': signed,
  };
  const qs = Object.keys(q)
    .sort()
    .map((k) => `${enc(k)}=${enc(q[k])}`)
    .join('&');
  const canonical = [method, u.pathname, qs, hdrs, signed, 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(canonical)].join('\n');
  const kDate = hmac(`AWS4${c.secret}`, day);
  const kSign = hmac(hmac(hmac(kDate, c.region), 's3'), 'aws4_request');
  const sig = createHmac('sha256', kSign).update(toSign).digest('hex');
  return `${u.origin}${u.pathname}?${qs}&X-Amz-Signature=${sig}`;
}
