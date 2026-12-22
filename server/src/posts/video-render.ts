import { Injectable, Logger } from '@nestjs/common';
import { TEMPLATE_RATIOS, type TemplateRatio } from '@lite/shared';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from '../common/env';
import { StorageService } from '../files/storage.service';

/** 영상 최대 길이 (초). 릴스는 15분까지 되지만 서버 부담 때문에 자른다 */
const MAX_SEC = 180;
const TIMEOUT_MS = 10 * 60_000;

/**
 * ffmpeg 인자: 원본 영상을 비율에 맞게 가운데 잘라 채우고, 틀 PNG(앱이 그린 틀 + 글자)를 덮는다.
 * 인스타 · 스레드 규격: H.264 · yuv420p · 30fps · AAC, moov 앞으로(faststart).
 */
export function ffmpegArgs(src: string, overlay: string, out: string, ratio: TemplateRatio): string[] {
  const { w, h } = TEMPLATE_RATIOS[ratio];
  return [
    '-y',
    '-i', src,
    '-i', overlay,
    '-filter_complex',
    `[0:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=30[bg];` +
      `[1:v]scale=${w}:${h}[ov];[bg][ov]overlay=0:0:format=auto,format=yuv420p[v]`,
    '-map', '[v]',
    '-map', '0:a?',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '22',
    '-profile:v', 'high',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-ar', '44100',
    '-t', String(MAX_SEC),
    '-movflags', '+faststart',
    out,
  ];
}

/**
 * ffmpeg 인자: 인스타 피드용 사진. 인스타 피드는 4:5(세로) ~ 1.91:1(가로) 비율 · JPEG 만 받는다.
 * 범위를 벗어나면 인스타 앱처럼 가운데를 잘라 맞추고(범위 안이면 그대로), 가로 1440 이하 JPEG 로 바꾼다.
 */
export function igImageArgs(src: string, out: string): string[] {
  return [
    '-y',
    '-i', src,
    '-vf',
    "crop=w='min(iw,ih*1.91)':h='min(ih,iw*1.25)',scale='min(1440,iw)':-2",
    '-frames:v', '1',
    '-q:v', '2',
    out,
  ];
}

/** 게시글 영상에 템플릿 입히기 (서버의 ffmpeg) */
@Injectable()
export class VideoRenderer {
  private readonly logger = new Logger(VideoRenderer.name);

  constructor(private readonly storage: StorageService) {}

  private bin() {
    return env('FFMPEG_PATH') ?? 'ffmpeg';
  }

  /** 원본 영상 + 틀 PNG → 결과 영상 주소 */
  async render(d: { source: string; overlay: string; ratio: TemplateRatio }): Promise<string> {
    if (!this.storage.isOwnUrl(d.source) || !this.storage.isOwnUrl(d.overlay))
      throw new Error('올린 파일만 입힐 수 있어요.');
    const dir = await mkdtemp(join(tmpdir(), 'lite-render-'));
    try {
      const src = join(dir, 'src.mp4');
      const ov = join(dir, 'overlay.png');
      const out = join(dir, 'out.mp4');
      await writeFile(src, await this.storage.read(d.source));
      await writeFile(ov, await this.storage.read(d.overlay));
      await this.run(ffmpegArgs(src, ov, out, d.ratio));
      return await this.storage.put(`rendered/${randomUUID()}.mp4`, await readFile(out), 'video/mp4');
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** 인스타 피드에 맞는 사진 주소 (비율 맞춤 + JPEG). 우리 저장소 파일이 아니면 그대로 */
  async igImage(url: string): Promise<string> {
    if (!this.storage.isOwnUrl(url)) return url;
    const dir = await mkdtemp(join(tmpdir(), 'lite-igimg-'));
    try {
      const src = join(dir, 'src');
      const out = join(dir, 'out.jpg');
      await writeFile(src, await this.storage.read(url));
      await this.run(igImageArgs(src, out));
      return await this.storage.put(`rendered/${randomUUID()}.jpg`, await readFile(out), 'image/jpeg');
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private run(args: string[]) {
    return new Promise<void>((resolve, reject) => {
      const p = spawn(this.bin(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (b: Buffer) => {
        err = (err + b.toString()).slice(-2000);
      });
      const t = setTimeout(() => {
        p.kill('SIGKILL');
        reject(new Error('영상 만들기가 너무 오래 걸려요 (10분).'));
      }, TIMEOUT_MS);
      p.on('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(t);
        reject(new Error(e.code === 'ENOENT' ? '서버에 ffmpeg 가 없어요.' : e.message));
      });
      p.on('close', (code) => {
        clearTimeout(t);
        if (code === 0) return resolve();
        this.logger.warn(`ffmpeg ${code}: ${err}`);
        reject(new Error(`영상을 만들지 못했어요 (ffmpeg ${code}).`));
      });
    });
  }
}
