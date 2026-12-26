import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type Job } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { canLease, needsAssign } from './lease-rules';

export const LEASE_SECONDS = 600;
/** POS 연동 코드 만들기 (pos.build) 는 Claude Code 가 사이트를 조사 · 시험하느라 오래 걸린다 */
export const BUILD_LEASE_SECONDS = 2 * 3600;

export interface EnqueueOptions {
  queue?: 'browser' | 'ai';
  dedupeKey?: string;
  priority?: number;
  runAfter?: Date;
  maxAttempts?: number;
  connectionId?: string | null;
  storeId?: string | null;
  userId?: string | null;
  pinWorkerId?: string | null;
}

const ACTIVE: Job['state'][] = ['queued', 'leased', 'challenge'];

/**
 * 작업 대기열 (안성깍두기 jobs 이식). 리스로 빌려 가고, 리스가 끝나도 결과가 없으면 다시 대기열로.
 * 여러 맥이 동시에 가져가도 겹치지 않는다(FOR UPDATE SKIP LOCKED).
 * dedupeKey 는 진행 중인 작업끼리만 막는다(끝나면 비운다).
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async enqueue(kind: string, params: unknown, o: EnqueueOptions = {}): Promise<Job> {
    const data: Prisma.JobUncheckedCreateInput = {
      kind,
      queue: o.queue ?? (kind.startsWith('ai.') ? 'ai' : 'browser'),
      params: J(params),
      priority: o.priority ?? 5,
      runAfter: o.runAfter ?? new Date(),
      maxAttempts: o.maxAttempts ?? 3,
      dedupeKey: o.dedupeKey ?? null,
      connectionId: o.connectionId ?? null,
      storeId: o.storeId ?? null,
      userId: o.userId ?? null,
      pinWorkerId: o.pinWorkerId ?? null,
    };
    if (!o.dedupeKey) return this.prisma.job.create({ data });
    const cur = await this.prisma.job.findUnique({ where: { dedupeKey: o.dedupeKey } });
    if (cur) return cur;
    try {
      return await this.prisma.job.create({ data });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const j = await this.prisma.job.findUnique({ where: { dedupeKey: o.dedupeKey } });
        if (j) return j;
      }
      throw e;
    }
  }

  /**
   * 브라우저 작업 빌려 주기. 이 맥에 배정된 연결 + 배정 안 된 연결의 일만.
   * 배정 안 된 연결은 여기서 이 맥에 배정한다(먼저 배정한 맥이 있으면 돌려놓는다).
   */
  async leaseBrowser(workerId: string, kinds: string[], max: number): Promise<Job[]> {
    if (!kinds.length || max < 1) return [];
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE "Job" SET state = 'leased'::"JobState",
          "workerId" = ${workerId},
          "leaseUntil" = now() + make_interval(secs => (CASE WHEN kind = 'pos.build' THEN ${BUILD_LEASE_SECONDS}::int ELSE ${LEASE_SECONDS}::int END)::double precision),
          attempts = attempts + 1,
          "startedAt" = COALESCE("startedAt", now())
      WHERE id IN (
        SELECT j.id FROM "Job" j
        LEFT JOIN "Connection" c ON c.id = j."connectionId"
        WHERE j.queue = 'browser' AND j.state = 'queued'::"JobState" AND j."runAfter" <= now()
          AND j.kind = ANY(${kinds}::text[])
          AND (j."pinWorkerId" IS NULL OR j."pinWorkerId" = ${workerId})
          AND (j."connectionId" IS NULL OR c."workerId" IS NULL OR c."workerId" = ${workerId})
        ORDER BY j.priority, j."createdAt"
        LIMIT ${max}
        FOR UPDATE OF j SKIP LOCKED
      )
      RETURNING id`;
    if (!rows.length) return [];
    const jobs = await this.prisma.job.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    const out: Job[] = [];
    for (const j of jobs) {
      if (!j.connectionId) {
        out.push(j);
        continue;
      }
      const c = await this.prisma.connection.findUnique({
        where: { id: j.connectionId },
        select: { workerId: true },
      });
      const cand = { connectionId: j.connectionId, connWorkerId: c?.workerId ?? null, pinWorkerId: j.pinWorkerId };
      if (c && needsAssign(cand)) {
        const n = await this.prisma.connection.updateMany({
          where: { id: j.connectionId, workerId: null },
          data: { workerId },
        });
        if (n.count === 1) {
          out.push(j);
          continue;
        }
        const again = await this.prisma.connection.findUnique({
          where: { id: j.connectionId },
          select: { workerId: true },
        });
        cand.connWorkerId = again?.workerId ?? null;
      }
      if (!c || canLease(cand, workerId)) out.push(j);
      else await this.release(j.id);
    }
    return out;
  }

  /** AI 작업 빌려 주기 (아무 작업자나) */
  async leaseAi(workerId: string, max: number, kinds: string[]): Promise<Job[]> {
    if (!kinds.length || max < 1) return [];
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE "Job" SET state = 'leased'::"JobState",
          "workerId" = ${workerId},
          "leaseUntil" = now() + make_interval(secs => ${LEASE_SECONDS}),
          attempts = attempts + 1,
          "startedAt" = COALESCE("startedAt", now())
      WHERE id IN (
        SELECT id FROM "Job"
        WHERE queue = 'ai' AND state = 'queued'::"JobState" AND "runAfter" <= now()
          AND kind = ANY(${kinds}::text[])
        ORDER BY priority, "createdAt"
        LIMIT ${max}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    if (!rows.length) return [];
    return this.prisma.job.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
  }

  /** 가져간 것을 없던 일로 (attempts 도 되돌림) */
  async release(id: string) {
    await this.prisma.job.update({
      where: { id },
      data: { state: 'queued', workerId: null, leaseUntil: null, attempts: { decrement: 1 } },
    });
  }

  /** 이 작업자가 맡은 진행 중 작업 */
  async mine(workerId: string, id: string) {
    const j = await this.prisma.job.findUnique({ where: { id } });
    if (!j || j.workerId !== workerId || !['leased', 'challenge'].includes(j.state)) return null;
    return j;
  }

  async extend(id: string, seconds = LEASE_SECONDS) {
    await this.prisma.job.updateMany({
      where: { id, state: { in: ['leased', 'challenge'] } },
      data: { leaseUntil: new Date(Date.now() + seconds * 1000) },
    });
  }

  async complete(id: string, result: unknown) {
    await this.prisma.job.update({
      where: { id },
      data: {
        state: 'done',
        result: J(result ?? {}),
        error: null,
        dedupeKey: null,
        leaseUntil: null,
        challenge: Prisma.DbNull,
        finishedAt: new Date(),
      },
    });
  }

  /** 재시도할 수 있으면 1분 · 4분 · 9분 뒤 다시. 끝났으면 true(최종 실패) */
  async fail(
    id: string,
    error: string,
    retryable: boolean,
    extra: { screenshot?: string | null; delayMs?: number } = {},
  ): Promise<boolean> {
    const job = await this.prisma.job.findUnique({ where: { id } });
    if (!job) return true;
    const retry = retryable && job.attempts < job.maxAttempts;
    await this.prisma.job.update({
      where: { id },
      data: retry
        ? {
            state: 'queued',
            error: error.slice(0, 1000),
            screenshot: extra.screenshot ?? job.screenshot,
            workerId: null,
            leaseUntil: null,
            challenge: Prisma.DbNull,
            runAfter: new Date(Date.now() + (extra.delayMs ?? job.attempts ** 2 * 60_000)),
          }
        : {
            state: 'failed',
            error: error.slice(0, 1000),
            screenshot: extra.screenshot ?? job.screenshot,
            dedupeKey: null,
            leaseUntil: null,
            challenge: Prisma.DbNull,
            finishedAt: new Date(),
          },
    });
    return !retry;
  }

  /** 연결이 끊기면 그 연결의 남은 일을 취소 */
  async cancelForConnection(connectionId: string, why = '연결이 끊겨 취소') {
    await this.prisma.job.updateMany({
      where: { connectionId, state: { in: ACTIVE } },
      data: { state: 'canceled', dedupeKey: null, finishedAt: new Date(), error: why },
    });
  }

  /** 리스가 끝났는데 결과가 없는 일을 다시 대기열로 (처리기가 죽었으면) */
  async requeueExpired() {
    try {
      const n = await this.prisma.$executeRaw`
        UPDATE "Job"
        SET state = CASE WHEN attempts >= "maxAttempts" THEN 'failed'::"JobState" ELSE 'queued'::"JobState" END,
            error = COALESCE(error, '리스 만료: 처리기 응답 없음'),
            "workerId" = CASE WHEN attempts >= "maxAttempts" THEN "workerId" ELSE NULL END,
            "dedupeKey" = CASE WHEN attempts >= "maxAttempts" THEN NULL ELSE "dedupeKey" END,
            "leaseUntil" = NULL,
            "finishedAt" = CASE WHEN attempts >= "maxAttempts" THEN now() ELSE NULL END
        WHERE state IN ('leased'::"JobState", 'challenge'::"JobState") AND "leaseUntil" < now()`;
      if (n > 0) this.logger.warn(`리스가 끝난 작업 ${n}건을 정리했다.`);
    } catch (e) {
      this.logger.error(`리스 정리 실패: ${(e as Error).message}`);
    }
  }

  /** 대기열에서 이 일 앞에 남은 수 (AI 화면용) */
  ahead(j: Job) {
    if (j.state !== 'queued') return Promise.resolve(0);
    return this.prisma.job.count({
      where: {
        queue: j.queue,
        state: 'queued',
        OR: [
          { priority: { lt: j.priority } },
          { priority: j.priority, createdAt: { lt: j.createdAt } },
        ],
      },
    });
  }
}
