import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { AiJobState } from '@lite/shared';
import type { Job } from '@prisma/client';
import { JobsService } from '../jobs/jobs.service';
import { AI_PRIORITY, type AiKind } from '../jobs/kinds';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';

/**
 * AI 작업 대기열 (docs/PLAN.md 9장, 안성깍두기 local-ai.service 이식).
 * 서버는 ai.* 작업을 쌓기만 한다. 맥미니 AI 작업자(구독 Claude Code)가 /collector/ai/lease 로 가져가 처리하고,
 * AI_VIA 가 local 이 아니면 서버 안의 AiRunner 가 같은 지시문으로 Claude API 를 부른다.
 */
export const aiViaLocal = () => (process.env.AI_VIA ?? 'local').trim().toLowerCase() === 'local';

/** 사람이 기다리는 일: 이 시간이 지나면 화면은 "준비되면 알려 드릴게요"(deferred) */
export const WAIT_MS = 55_000;

export interface AiFile {
  name: string;
  mime: string;
  url: string;
}

/** 작업자가 Claude 를 한 번 부르는 데 필요한 것 */
export interface AiTask {
  system: string;
  prompt: string;
  /** 기대하는 JSON 모양 (JSON Schema) */
  schema: unknown;
  effort?: 'low' | 'medium' | 'high';
  files?: AiFile[];
  maxTokens?: number;
}

export interface AiOut {
  text: string;
  model?: string | null;
  usage?: { input?: number; output?: number; cache?: number; cacheWrite?: number; costUsd?: number; ms?: number };
}

type P = Record<string, any>;

export interface AiFinish {
  /** 화면이 받을 결과 (AiJobState.result) */
  data?: unknown;
  /** 한도에 세는 개수 */
  units?: number;
  storeId?: string | null;
}

export interface AiHandler {
  /** 지금 처리할 필요가 없으면 null (이미 답했거나 지워짐) */
  build(params: P, job: Job): Promise<AiTask | null>;
  /** 답 저장. 읽을 수 없는 답이면 던진다(다시 시도) */
  finish(params: P, out: AiOut, job: Job): Promise<AiFinish>;
  /** 다시 시도하지 않고 끝났을 때 */
  failed?(params: P, error: string, job: Job): Promise<void>;
}

export interface LeasedTask extends AiTask {
  id: string;
  kind: string;
  attempts: number;
}

@Injectable()
export class AiQueue {
  private readonly logger = new Logger(AiQueue.name);
  private readonly handlers = new Map<string, AiHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
  ) {}

  register(kind: AiKind, h: AiHandler) {
    this.handlers.set(kind, h);
  }

  /** 사람이 기다리는 일은 2번, 미리 만드는 일은 5번까지 */
  enqueue(
    kind: AiKind,
    params: P,
    o: { storeId?: string | null; userId?: string | null; dedupeKey?: string; maxAttempts?: number } = {},
  ) {
    return this.jobs.enqueue(kind, params, {
      queue: 'ai',
      priority: AI_PRIORITY[kind],
      maxAttempts: o.maxAttempts ?? (AI_PRIORITY[kind] <= 1 ? 2 : 5),
      storeId: o.storeId ?? null,
      userId: o.userId ?? null,
      dedupeKey: o.dedupeKey,
    });
  }

  /** 작업자에게 넘길 일 (지시문은 이때 만든다: 그 사이 답한 리뷰는 빠진다) */
  async lease(workerId: string, max: number): Promise<LeasedTask[]> {
    const out: LeasedTask[] = [];
    const kinds = [...this.handlers.keys()];
    for (let guard = 0; out.length < max && guard < max + 10; guard++) {
      const [j] = await this.jobs.leaseAi(workerId, 1, kinds);
      if (!j) break;
      const h = this.handlers.get(j.kind)!;
      let t: AiTask | null;
      try {
        t = await h.build(params(j), j);
      } catch (e) {
        await this.end(j, `준비 실패: ${(e as Error).message}`, false);
        continue;
      }
      if (!t) {
        await this.jobs.complete(j.id, { skipped: true });
        continue;
      }
      out.push({ ...t, id: j.id, kind: j.kind, attempts: j.attempts });
      // 첨부는 lease 때 정한 것을 file 요청에서 다시 찾는다
      if (t.files?.length)
        await this.prisma.job.update({
          where: { id: j.id },
          data: { params: J({ ...params(j), _files: t.files }) },
        });
    }
    return out;
  }

  private async mine(workerId: string, id: string) {
    const j = await this.jobs.mine(workerId, id);
    if (!j || j.queue !== 'ai') throw new NotFoundException('맡은 작업이 아니에요.');
    const h = this.handlers.get(j.kind);
    if (!h) throw new BadRequestException(`모르는 AI 작업이에요: ${j.kind}`);
    return { j, h };
  }

  /** 첨부 하나의 주소 (작업자에게는 내용을 base64 로 준다) */
  async file(workerId: string, id: string, i: number): Promise<AiFile> {
    const { j } = await this.mine(workerId, id);
    const f = ((params(j)._files ?? []) as AiFile[])[i];
    if (!f) throw new NotFoundException('첨부가 없어요.');
    return f;
  }

  async done(workerId: string, id: string, out: AiOut, executor: 'local' | 'api' = 'local') {
    const { j, h } = await this.mine(workerId, id);
    let fin: AiFinish;
    try {
      fin = await h.finish(params(j), out, j);
    } catch (e) {
      const msg = `답을 읽지 못했어요: ${(e as Error).message}`;
      this.logger.warn(`${j.kind} ${j.id} ${msg}`);
      await this.fail(workerId, id, msg, true);
      return { ok: false };
    }
    await this.jobs.complete(id, { data: fin.data ?? null, model: out.model ?? null });
    const storeId = fin.storeId ?? j.storeId ?? (params(j).storeId as string | undefined) ?? null;
    const owner = storeId
      ? await this.prisma.store.findUnique({ where: { id: storeId }, select: { ownerId: true } })
      : null;
    await this.prisma.aiUsage
      .create({
        data: {
          kind: j.kind,
          executor,
          workerId: workerId === 'server' ? null : workerId,
          model: out.model ?? null,
          ownerId: owner?.ownerId ?? j.userId,
          storeId,
          jobId: j.id,
          units: fin.units ?? 0,
          inputTokens: int(out.usage?.input),
          outputTokens: int(out.usage?.output),
          cacheReadTokens: int(out.usage?.cache),
          cacheWriteTokens: int(out.usage?.cacheWrite),
          costUsd: typeof out.usage?.costUsd === 'number' && Number.isFinite(out.usage.costUsd) ? out.usage.costUsd : null,
          ms: out.usage?.ms != null ? int(out.usage.ms) : (j.startedAt ? Date.now() - j.startedAt.getTime() : null),
        },
      })
      .catch((e: Error) => this.logger.warn(`AI 사용량 기록 실패: ${e.message}`));
    return { ok: true };
  }

  /** retry: 구독 한도처럼 조금 뒤 다시 할 일 (다른 맥이 먼저 가져갈 수 있게 30초 뒤) */
  async fail(workerId: string, id: string, error: string, retry: boolean) {
    const { j } = await this.mine(workerId, id);
    const final = await this.jobs.fail(id, error, retry, { delayMs: 30_000 });
    if (final) await this.end(j, error, true);
    return { ok: true };
  }

  private async end(j: Job, error: string, already: boolean) {
    if (!already) await this.jobs.fail(j.id, error, false);
    await this.handlers
      .get(j.kind)
      ?.failed?.(params(j), error, j)
      .catch((e: Error) => this.logger.warn(`AI 실패 기록 실패 ${j.id}: ${e.message}`));
  }

  /** 화면용 상태 */
  async state<T = unknown>(j: Job): Promise<AiJobState<T>> {
    const waited = Date.now() - j.createdAt.getTime();
    const status: AiJobState['status'] =
      j.state === 'done'
        ? 'done'
        : j.state === 'failed' || j.state === 'canceled'
          ? 'failed'
          : waited > WAIT_MS
            ? 'deferred'
            : j.state === 'queued'
              ? 'queued'
              : 'running';
    const result = (j.result as { data?: T } | null)?.data ?? null;
    return {
      id: j.id,
      status,
      result: j.state === 'done' ? result : null,
      error: j.state === 'failed' || j.state === 'canceled' ? (j.error ?? 'AI 작업이 실패했어요.') : null,
      ahead: await this.jobs.ahead(j),
    };
  }
}

const params = (j: Job) => (j.params ?? {}) as P;
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
