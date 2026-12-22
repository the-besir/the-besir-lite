import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from '../common/env';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';

/** 이보다 작은 사진은 그대로 (앱이 이미 줄여서 올린다) */
const IMAGE_MIN_BYTES = 1024 * 1024;
const TIMEOUT_MS = 20 * 60_000;

/**
 * ffmpeg 인자: 영상 압축. 긴 변 1920(세로 1080x1920 · 가로 1920x1080) 이하, 30fps 이하,
 * H.264 CRF 26 · yuv420p · AAC 128k, moov 앞으로(faststart). 인스타 릴스 · 스레드 규격 안.
 */
export function videoCompressArgs(src: string, out: string): string[] {
  return [
    '-y',
    '-i', src,
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-vf',
    "scale='if(gte(iw,ih),min(1920,iw),-2)':'if(gte(iw,ih),-2,min(1920,ih))',scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p",
    '-fpsmax', '30',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '26',
    '-profile:v', 'high',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-ar', '44100',
    '-movflags', '+faststart',
    out,
  ];
}

/** ffmpeg 인자: 큰 JPEG 를 긴 변 2048 · 품질 낮춰 다시 저장 (앱을 거치지 않고 올라온 사진용) */
export function imageCompressArgs(src: string, out: string): string[] {
  return ['-y', '-i', src, '-vf', "scale='if(gte(iw,ih),min(2048,iw),-2)':'if(gte(iw,ih),-2,min(2048,ih))'", '-frames:v', '1', '-q:v', '4', out];
}

/**
 * 올린 사진 · 영상을 서버가 압축해 **같은 키에 덮어쓴다** (주소가 그대로라 게시글 · 기록을 고칠 필요가 없다).
 * - 영상: 항상 (키가 .mp4 로 만들어진다, files.controller)
 * - 사진: 1MB 넘는 JPEG 만 (앱 · 운영자 화면은 올리기 전에 줄인다)
 * - 결과가 원본보다 크면 원본을 둔다. 한 번에 하나씩(서버 부담), 서버가 다시 켜지면 남은 일은 버린다(원본 그대로)
 * - 게시글 올리기 · 영상 입히기는 wait() 로 압축이 끝나길 기다린 뒤 파일을 쓴다
 */
@Injectable()
export class MediaCompressor {
  private readonly logger = new Logger(MediaCompressor.name);
  private chain: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
  ) {}

  enqueue(url: string, mime: string, size: number) {
    const video = mime.startsWith('video/');
    if (!video && !(mime === 'image/jpeg' && size > IMAGE_MIN_BYTES)) return;
    if (this.pending.has(url)) return;
    const job = this.chain
      .then(() => this.compress(url, video))
      .catch((e: Error) => this.logger.warn(`압축 실패 ${url}: ${e.message}`))
      .finally(() => this.pending.delete(url));
    this.chain = job;
    this.pending.set(url, job);
  }

  /** 이 주소들의 압축이 끝날 때까지 (최대 ms). 압축 중이 아니면 바로 */
  async wait(urls: string[], ms = 15 * 60_000) {
    const L = urls.map((u) => this.pending.get(u)).filter((p): p is Promise<void> => !!p);
    if (!L.length) return;
    await Promise.race([Promise.all(L), new Promise((r) => setTimeout(r, ms))]);
  }

  private async compress(url: string, video: boolean) {
    const key = this.storage.keyOf(url);
    if (!key) return;
    const dir = await mkdtemp(join(tmpdir(), 'lite-compress-'));
    try {
      const src = join(dir, 'src');
      const out = join(dir, video ? 'out.mp4' : 'out.jpg');
      await this.storage.download(url, src);
      const origSize = (await stat(src)).size;
      await this.run(video ? videoCompressArgs(src, out) : imageCompressArgs(src, out));
      const buf = await readFile(out);
      if (!buf.length || buf.length >= origSize) {
        this.logger.log(`압축 건너뜀 (더 작아지지 않음) ${key}`);
        return;
      }
      const mime = video ? 'video/mp4' : 'image/jpeg';
      await this.storage.put(key, buf, mime);
      await this.prisma.file.updateMany({ where: { key }, data: { mime, size: buf.length } }).catch(() => undefined);
      this.logger.log(`압축 ${key}: ${mb(origSize)} → ${mb(buf.length)}`);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private run(args: string[]) {
    return new Promise<void>((resolve, reject) => {
      const p = spawn(env('FFMPEG_PATH') ?? 'ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (b: Buffer) => {
        err = (err + b.toString()).slice(-1500);
      });
      const t = setTimeout(() => {
        p.kill('SIGKILL');
        reject(new Error('압축이 너무 오래 걸려요'));
      }, TIMEOUT_MS);
      p.on('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(t);
        reject(new Error(e.code === 'ENOENT' ? '서버에 ffmpeg 가 없어요' : e.message));
      });
      p.on('close', (code) => {
        clearTimeout(t);
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg ${code}: ${err.slice(-300)}`));
      });
    });
  }
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`;
