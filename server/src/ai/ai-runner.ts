import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { env } from '../common/env';
import { StorageService } from '../files/storage.service';
import { AiQueue, aiViaLocal, type LeasedTask } from './ai-queue.service';
import { ClaudeClient } from './claude.client';

const IMAGE = /^image\/(jpeg|png|gif|webp)$/;

/**
 * AI_VIA 가 local 이 아니면 서버 안에서 AI 작업을 처리한다 (작업자 이름 'server').
 * 맥미니와 같은 lease → done/fail 길을 타서 저장 · 사용량 기록이 같다.
 */
@Injectable()
export class AiRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AiRunner.name);
  private stopped = false;

  constructor(
    private readonly queue: AiQueue,
    private readonly claude: ClaudeClient,
    private readonly storage: StorageService,
  ) {}

  onApplicationBootstrap() {
    if (aiViaLocal() || env('JOB_WORKER') === 'off') return;
    const n = Math.max(1, Number(env('AI_CONCURRENCY') ?? 2));
    for (let i = 0; i < n; i++) void this.loop();
    this.logger.log(`서버 AI 처리기 시작 (Claude API, 동시 ${n}개)`);
  }

  onApplicationShutdown() {
    this.stopped = true;
  }

  private async loop() {
    while (!this.stopped) {
      try {
        const [t] = await this.queue.lease('server', 1);
        if (!t) {
          await sleep(2000);
          continue;
        }
        await this.runOne(t);
      } catch (e) {
        this.logger.warn(`AI 처리기 오류: ${(e as Error).message}`);
        await sleep(10_000);
      }
    }
  }

  private async runOne(t: LeasedTask) {
    try {
      const images: { mime: string; data: Buffer }[] = [];
      for (const f of t.files ?? [])
        if (IMAGE.test(f.mime)) images.push({ mime: f.mime, data: await this.storage.read(f.url) });
      const out = await this.claude.run({ ...t, images });
      await this.queue.done('server', t.id, out, 'api');
    } catch (e) {
      await this.queue.fail('server', t.id, (e as Error).message, true).catch(() => undefined);
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
