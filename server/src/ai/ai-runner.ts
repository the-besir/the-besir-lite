import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { env } from '../common/env';
import { StorageService } from '../files/storage.service';
import { AiQueue, aiViaLocal, type LeasedTask } from './ai-queue.service';
import { ClaudeClient } from './claude.client';
import { CliError, cliOn, runClaudeCli } from './claude-cli';

const IMAGE = /^image\/(jpeg|png|gif|webp)$/;

/** 구독 한도에 걸리면 이만큼 쉬었다가 다시 받는다 */
const LIMIT_PAUSE_MS = 10 * 60_000;

/**
 * 서버 안에서 AI 작업을 처리한다 (작업자 이름 'server'). 맥미니와 같은 lease → done/fail 길을 타서 저장 · 사용량 기록이 같다.
 * - AI_VIA=local(기본)이고 CLAUDE_CODE_OAUTH_TOKEN 이 있으면: 구독 Claude Code(`claude -p`, claude-cli.ts).
 *   맥미니 AI 작업자와 같이 켜도 겹치지 않는다(대기열이 하나씩 빌려 줌). 동시 처리 수는 AI_SERVER_CONCURRENCY(기본 2)
 * - AI_VIA=api: Claude API (ANTHROPIC_API_KEY, 예비 경로)
 * - 그 밖(local 인데 토큰 없음): 처리하지 않는다. 맥미니가 가져간다
 */
@Injectable()
export class AiRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AiRunner.name);
  private stopped = false;
  private cli = false;
  private pausedUntil = 0;

  constructor(
    private readonly queue: AiQueue,
    private readonly claude: ClaudeClient,
    private readonly storage: StorageService,
  ) {}

  onApplicationBootstrap() {
    if (env('JOB_WORKER') === 'off') return;
    this.cli = aiViaLocal();
    if (this.cli && !cliOn()) return;
    const n = Math.max(1, Number(env(this.cli ? 'AI_SERVER_CONCURRENCY' : 'AI_CONCURRENCY') ?? 2));
    for (let i = 0; i < n; i++) void this.loop();
    this.logger.log(`서버 AI 처리기 시작 (${this.cli ? '구독 Claude Code' : 'Claude API'}, 동시 ${n}개)`);
  }

  onApplicationShutdown() {
    this.stopped = true;
  }

  private async loop() {
    while (!this.stopped) {
      try {
        if (Date.now() < this.pausedUntil) {
          await sleep(30_000);
          continue;
        }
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
      if (this.cli) {
        const files: { name: string; data: Buffer }[] = [];
        for (const f of t.files ?? []) files.push({ name: f.name, data: await this.storage.read(f.url) });
        const out = await runClaudeCli({ ...t, files });
        await this.queue.done('server', t.id, out, 'local');
        this.logger.log(`${t.kind} ok ${Math.round((out.usage?.ms ?? 0) / 1000)}초 ${out.model ?? ''}`);
        return;
      }
      const images: { mime: string; data: Buffer }[] = [];
      for (const f of t.files ?? [])
        if (IMAGE.test(f.mime)) images.push({ mime: f.mime, data: await this.storage.read(f.url) });
      const out = await this.claude.run({ ...t, images });
      await this.queue.done('server', t.id, out, 'api');
    } catch (e) {
      const limited = e instanceof CliError && e.limited;
      if (limited) this.pausedUntil = Date.now() + LIMIT_PAUSE_MS;
      const msg = limited
        ? `구독 사용 한도에 걸렸어요. 조금 뒤에 다시 해 주세요. (${(e as Error).message})`
        : (e as Error).message;
      this.logger.warn(`${t.kind} fail ${msg}`);
      await this.queue.fail('server', t.id, msg, true).catch(() => undefined);
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
