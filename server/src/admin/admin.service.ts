import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  PLANS,
  type AdminConnection,
  type AdminOwner,
  type AdminSummary,
  type AiUsageRow,
  type ChannelKey,
  type ConnectionStatus,
  type JobRow,
  type PlanKey,
  type Worker as WorkerView,
} from '@lite/shared';
import { Prisma, type ConnStatus, type JobState, type Subscription, type Worker } from '@prisma/client';
import { effectivePlan, monthlyValue } from '../billing/limits';
import { paymentView } from '../billing/billing.service';
import { randomToken, sha256 } from '../common/crypto';
import { kstDate, kstDayStart, lastDays } from '../common/kst';
import { AuditService } from '../core/audit.service';
import { isOnline } from '../jobs/lease-rules';
import { PrismaService } from '../prisma/prisma.service';
import { toConnection, toStore } from '../views/views';

const DAY = 86_400_000;
/** 연결 상태를 하나로 모을 때 눈여겨볼 순서 */
const ATTENTION: ConnectionStatus[] = ['challenge', 'needs_login', 'error', 'connecting', 'connected', 'none'];

const mrrOf = (s: Subscription | null) =>
  s && (s.status === 'active' || s.status === 'past_due') ? monthlyValue(PLANS[s.plan as PlanKey] ?? PLANS.free, s.cycle) : 0;

/** 운영자 콘솔 (docs/API.md 운영자) */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async summary(): Promise<AdminSummary> {
    const now = Date.now();
    const today = kstDayStart(kstDate());
    const since30 = new Date(now - 30 * DAY);
    const [owners, stores, subs, users30, payments, collected, replied, posted, aiJobs, failedJobs, qBrowser, qAi, oldest] =
      await Promise.all([
        this.prisma.user.count({ where: { role: 'OWNER', deletedAt: null } }),
        this.prisma.store.count({ where: { deletedAt: null } }),
        this.prisma.subscription.findMany({ where: { user: { role: 'OWNER', deletedAt: null } } }),
        this.prisma.user.findMany({ where: { role: 'OWNER', createdAt: { gte: since30 } }, select: { createdAt: true } }),
        this.prisma.payment.findMany({ where: { status: 'paid', paidAt: { gte: new Date(now - 60 * DAY) } }, select: { paidAt: true, plan: true, cycle: true } }),
        this.prisma.inboxItem.count({ where: { createdAt: { gte: today } } }),
        this.prisma.inboxItem.count({ where: { replyStatus: 'posted', replyAt: { gte: today } } }),
        this.prisma.post.count({ where: { publishedAt: { gte: today } } }),
        this.prisma.job.count({ where: { queue: 'ai', createdAt: { gte: today } } }),
        this.prisma.job.count({ where: { state: 'failed', finishedAt: { gte: today } } }),
        this.prisma.job.count({ where: { queue: 'browser', state: 'queued' } }),
        this.prisma.job.count({ where: { queue: 'ai', state: 'queued' } }),
        this.prisma.job.findFirst({ where: { state: 'queued', runAfter: { lte: new Date() } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      ]);
    const paying = subs.filter((s) => (s.status === 'active' || s.status === 'past_due') && s.plan !== 'free');
    const canceled30 = subs.filter((s) => s.canceledAt && s.canceledAt.getTime() >= since30.getTime()).length;
    const days = lastDays(30);
    return {
      owners,
      stores,
      paying: paying.length,
      trialing: subs.filter((s) => effectivePlan(s).key !== 'free' && s.status === 'trialing').length,
      mrr: paying.reduce((a, s) => a + mrrOf(s), 0),
      // 30일 해지율(%) = 30일 안에 해지한 수 / (지금 유료 + 해지한 수)
      churn30d: paying.length + canceled30 ? Math.round((canceled30 / (paying.length + canceled30)) * 1000) / 10 : 0,
      signups: days.map((date) => ({ date, count: users30.filter((u) => kstDate(u.createdAt) === date).length })),
      // 그날까지 30일 동안 결제된 금액의 월 환산 합
      mrrTrend: days.map((date) => {
        const end = kstDayStart(date).getTime() + DAY;
        const L = payments.filter((p) => p.paidAt.getTime() < end && p.paidAt.getTime() >= end - 30 * DAY);
        return { date, mrr: L.reduce((a, p) => a + monthlyValue(PLANS[p.plan as PlanKey] ?? PLANS.free, p.cycle), 0) };
      }),
      today: { collected, replied, posted, aiJobs, failedJobs },
      queue: {
        browser: qBrowser,
        ai: qAi,
        oldestMin: oldest ? Math.round((now - oldest.createdAt.getTime()) / 60_000) : 0,
      },
    };
  }

  private async ownerRows(where: Prisma.UserWhereInput): Promise<AdminOwner[]> {
    const L = await this.prisma.user.findMany({
      where: { role: 'OWNER', deletedAt: null, ...where },
      include: { subscription: true, stores: { where: { deletedAt: null }, include: { connections: true } } },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return L.map((u) => {
      const conns: Partial<Record<ChannelKey, ConnectionStatus>> = {};
      for (const c of u.stores.flatMap((s) => s.connections)) {
        const cur = conns[c.channel as ChannelKey];
        if (!cur || ATTENTION.indexOf(c.status) < ATTENTION.indexOf(cur)) conns[c.channel as ChannelKey] = c.status;
      }
      const s = u.subscription;
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone,
        plan: (s ? effectivePlan(s).key : 'free'),
        status: s?.status ?? 'free',
        stores: u.stores.length,
        connections: conns,
        createdAt: u.createdAt.toISOString(),
        lastActiveAt: u.lastActiveAt?.toISOString() ?? null,
        mrr: mrrOf(s),
      };
    });
  }

  async owners(q?: string, plan?: string, status?: string) {
    const where: Prisma.UserWhereInput = {};
    if (q?.trim())
      where.OR = [
        { name: { contains: q.trim(), mode: 'insensitive' } },
        { email: { contains: q.trim(), mode: 'insensitive' } },
        { phone: { contains: q.trim() } },
        { stores: { some: { name: { contains: q.trim(), mode: 'insensitive' } } } },
      ];
    if (status) where.subscription = { status: status as Subscription['status'] };
    const rows = await this.ownerRows(where);
    return plan ? rows.filter((r) => r.plan === plan) : rows;
  }

  async owner(id: string) {
    const [row] = await this.ownerRows({ id });
    if (!row) throw new NotFoundException('사장님을 찾을 수 없어요.');
    const stores = await this.prisma.store.findMany({ where: { ownerId: id, deletedAt: null }, include: { connections: true } });
    const payments = await this.prisma.payment.findMany({ where: { userId: id }, orderBy: { paidAt: 'desc' }, take: 50 });
    return {
      owner: row,
      stores: stores.map(toStore),
      connections: stores.flatMap((s) => s.connections.map(toConnection)),
      payments: payments.map(paymentView),
    };
  }

  /** 시험용: 구독을 '결제 전'으로 되돌린다. 결제 기록 · 결제수단은 지우지 않는다 */
  async resetSubscription(actorId: string, userId: string) {
    const s = await this.prisma.subscription.findUnique({ where: { userId } });
    if (!s) throw new NotFoundException('구독을 찾을 수 없어요.');
    await this.prisma.subscription.update({
      where: { id: s.id },
      data: {
        plan: 'free',
        status: 'free',
        trialEndsAt: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        nextChargeAt: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        pendingPlan: null,
        pendingCycle: null,
        failures: 0,
      },
    });
    await this.audit.log({ actorId, action: 'subscription.reset', target: 'Subscription', targetId: s.id, diff: { from: { plan: s.plan, status: s.status } } });
    return this.owner(userId);
  }

  // ───────── 맥미니

  async workers(): Promise<WorkerView[]> {
    const since = new Date(Date.now() - DAY);
    const [L, accounts, done, failed] = await Promise.all([
      this.prisma.worker.findMany({ where: { revokedAt: null }, orderBy: { name: 'asc' } }),
      this.prisma.connection.groupBy({ by: ['workerId'], where: { workerId: { not: null } }, _count: { _all: true } }),
      this.prisma.job.groupBy({ by: ['workerId'], where: { state: 'done', finishedAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.job.groupBy({ by: ['workerId'], where: { state: 'failed', finishedAt: { gte: since } }, _count: { _all: true } }),
    ]);
    const n = (G: { workerId: string | null; _count: { _all: number } }[], id: string) => G.find((g) => g.workerId === id)?._count._all ?? 0;
    return L.map((w) => this.workerView(w, n(accounts, w.id), n(done, w.id), n(failed, w.id)));
  }

  private workerView(w: Worker, accounts: number, jobs24h: number, failed24h: number): WorkerView {
    const disk = w.disk as { usedGb?: number; totalGb?: number } | null;
    const sub = w.subscription as { label?: string; limitedUntil?: string | null } | null;
    return {
      id: w.id,
      name: w.name,
      kind: w.kind === 'ai' ? 'ai' : 'browser',
      online: isOnline(w),
      lastSeenAt: w.lastSeenAt?.toISOString() ?? null,
      version: w.version,
      running: w.running,
      concurrency: w.concurrency,
      accounts,
      disk: disk?.totalGb ? { usedGb: disk.usedGb ?? 0, totalGb: disk.totalGb } : null,
      subscription: w.kind === 'ai' ? { label: sub?.label ?? w.name, limitedUntil: sub?.limitedUntil ?? null, jobs24h } : null,
      jobs24h,
      failed24h,
    };
  }

  /** 접속 키 발급: 키는 이 응답에서 한 번만 보여 준다 */
  async createWorker(actorId: string, name: string, kind: 'browser' | 'ai') {
    if (await this.prisma.worker.findUnique({ where: { name } })) throw new BadRequestException('같은 이름의 맥이 있어요.');
    const key = `lw_${randomToken(32)}`;
    const w = await this.prisma.worker.create({ data: { name, kind, keyHash: sha256(key), keyPrefix: key.slice(0, 8) } });
    await this.audit.log({ actorId, action: 'worker.create', target: 'Worker', targetId: w.id, diff: { name, kind } });
    return { worker: this.workerView(w, 0, 0, 0), key };
  }

  /** 회수: 키를 막고 배정된 계정을 풀어 다른 맥이 가져가게 한다 */
  async revokeWorker(actorId: string, id: string) {
    const w = await this.prisma.worker.findUnique({ where: { id } });
    if (!w) throw new NotFoundException('맥을 찾을 수 없어요.');
    await this.prisma.worker.update({ where: { id }, data: { revokedAt: new Date(), name: `${w.name}#${Date.now()}` } });
    await this.prisma.connection.updateMany({ where: { workerId: id }, data: { workerId: null } });
    await this.audit.log({ actorId, action: 'worker.revoke', target: 'Worker', targetId: id });
    return { ok: true };
  }

  /** 연결 상태: 문제 있는 것(needs_login · error · challenge) 먼저, 그다음 오래 수집 안 된 순 */
  async connections(status?: string, channel?: string): Promise<AdminConnection[]> {
    const L = await this.prisma.connection.findMany({
      where: {
        status: status ? (status as ConnStatus) : { not: 'none' },
        ...(channel ? { channel } : {}),
        store: { deletedAt: null },
      },
      include: { store: { include: { owner: { select: { id: true, name: true } } } }, worker: { select: { name: true } } },
      take: 1000,
    });
    const bad = (s: string) => (['needs_login', 'error', 'challenge'].includes(s) ? 0 : 1);
    L.sort(
      (a, b) =>
        bad(a.status) - bad(b.status) ||
        (a.lastSyncAt?.getTime() ?? 0) - (b.lastSyncAt?.getTime() ?? 0),
    );
    return L.map((c) => ({
      id: c.id,
      ownerId: c.store.owner.id,
      ownerName: c.store.owner.name,
      storeName: c.store.name,
      channel: c.channel as ChannelKey,
      status: c.status,
      account: c.account,
      workerId: c.workerId,
      workerName: c.worker?.name ?? null,
      lastSyncAt: c.lastSyncAt?.toISOString() ?? null,
      error: c.error,
    }));
  }

  async moveConnection(actorId: string, id: string, workerId: string | null) {
    const c = await this.prisma.connection.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('연결을 찾을 수 없어요.');
    if (workerId) {
      const w = await this.prisma.worker.findUnique({ where: { id: workerId } });
      if (!w || w.revokedAt || w.kind !== 'browser') throw new BadRequestException('옮길 브라우저 맥을 골라 주세요.');
    }
    const next = await this.prisma.connection.update({ where: { id }, data: { workerId } });
    await this.audit.log({ actorId, action: 'connection.move', target: 'Connection', targetId: id, diff: { from: c.workerId, to: workerId } });
    return toConnection(next);
  }

  async jobs(state?: string, kind?: string): Promise<JobRow[]> {
    const where: Prisma.JobWhereInput = {};
    if (state) where.state = state as JobState;
    if (kind) where.kind = kind.endsWith('*') ? { startsWith: kind.slice(0, -1) } : kind;
    const L = await this.prisma.job.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
    const storeIds = [...new Set(L.flatMap((j) => (j.storeId ? [j.storeId] : [])))];
    const workerIds = [...new Set(L.flatMap((j) => (j.workerId ? [j.workerId] : [])))];
    const [stores, workers] = await Promise.all([
      this.prisma.store.findMany({ where: { id: { in: storeIds } }, select: { id: true, name: true } }),
      this.prisma.worker.findMany({ where: { id: { in: workerIds } }, select: { id: true, name: true } }),
    ]);
    return L.map((j) => ({
      id: j.id,
      kind: j.kind,
      storeName: stores.find((s) => s.id === j.storeId)?.name ?? null,
      workerName: j.workerId === 'server' ? 'server' : (workers.find((w) => w.id === j.workerId)?.name ?? null),
      state: j.state === 'canceled' ? 'failed' : j.state,
      attempts: j.attempts,
      error: j.error,
      note: jobNote(j.result),
      screenshot: j.screenshot,
      createdAt: j.createdAt.toISOString(),
      finishedAt: j.finishedAt?.toISOString() ?? null,
    }));
  }

  async retryJob(actorId: string, id: string) {
    const j = await this.prisma.job.findUnique({ where: { id } });
    if (!j) throw new NotFoundException('작업을 찾을 수 없어요.');
    if (j.state !== 'failed' && j.state !== 'canceled') throw new BadRequestException('실패한 작업만 다시 할 수 있어요.');
    await this.prisma.job.update({
      where: { id },
      data: { state: 'queued', runAfter: new Date(), maxAttempts: j.attempts + 1, finishedAt: null, workerId: null, leaseUntil: null },
    });
    // 답글 등록 실패였으면 다시 등록 대기로
    const itemId = (j.params as { itemId?: string }).itemId;
    if (itemId && j.kind.endsWith('.review-reply'))
      await this.prisma.inboxItem.update({ where: { id: itemId }, data: { replyStatus: 'queued', replyError: null } });
    await this.audit.log({ actorId, action: 'job.retry', target: 'Job', targetId: id });
    return { ok: true };
  }

  async aiUsage(days: number): Promise<AiUsageRow[]> {
    days = Math.min(90, Math.max(1, days || 14));
    const L = await this.prisma.aiUsage.findMany({
      where: { createdAt: { gte: new Date(Date.now() - days * DAY) } },
      select: { createdAt: true, kind: true, model: true, inputTokens: true, outputTokens: true, cacheReadTokens: true, cacheWriteTokens: true, costUsd: true, ms: true },
    });
    const m = new Map<string, AiUsageRow & { msSum: number; msN: number }>();
    for (const u of L) {
      const date = kstDate(u.createdAt);
      const k = `${date}|${u.kind}`;
      const r = m.get(k) ?? { date, kind: u.kind, jobs: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, apiUsd: 0, avgSec: 0, msSum: 0, msN: 0 };
      r.jobs++;
      r.inputTokens += u.inputTokens;
      r.outputTokens += u.outputTokens;
      r.cacheReadTokens += u.cacheReadTokens;
      r.cacheWriteTokens += u.cacheWriteTokens;
      r.apiUsd += u.costUsd ?? apiUsd(u);
      if (u.ms != null) {
        r.msSum += u.ms;
        r.msN++;
      }
      m.set(k, r);
    }
    return [...m.values()]
      .map(({ msSum, msN, ...r }) => ({ ...r, apiUsd: Math.round(r.apiUsd * 10_000) / 10_000, avgSec: msN ? Math.round(msSum / msN / 100) / 10 : 0 }))
      .sort((a, b) => b.date.localeCompare(a.date) || a.kind.localeCompare(b.kind));
  }

  async payments(status?: string) {
    const L = await this.prisma.payment.findMany({
      where: status ? { status: status as 'paid' | 'failed' | 'refunded' } : {},
      orderBy: { paidAt: 'desc' },
      take: 300,
    });
    return L.map(paymentView);
  }
}

/** 끝난 작업 결과 → 사람이 볼 한 줄 (실패 아님). 리뷰가 하나도 없는 매장은 '리뷰가 없습니다' */
function jobNote(result: Prisma.JsonValue | null): string | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const r = result as Record<string, unknown>;
  if (typeof r.note === 'string') return r.note;
  if (r.empty === true || (r.visitorReviews === 0 && r.blogReviews === 0)) return '리뷰가 없습니다';
  return null;
}

/**
 * 종량 API 값 ($ / 100만 토큰: 입력 · 출력 · 캐시 읽기 · 캐시 쓰기). 2026-12 기준.
 * Claude Code 가 계산해 준 값(costUsd)이 없을 때만 쓴다. 모델을 모르면 Opus 로 본다
 */
const API_PRICE: Record<string, [number, number, number, number]> = {
  opus: [4, 20, 0.2, 5],
  sonnet: [2, 10, 0.1, 2.5],
  haiku: [0.1, 0.5, 0.01, 0.125],
};

function apiUsd(u: { model: string | null; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }) {
  const [i, o, cr, cw] = API_PRICE[/haiku/.test(u.model ?? '') ? 'haiku' : /sonnet/.test(u.model ?? '') ? 'sonnet' : 'opus'];
  return (u.inputTokens * i + u.outputTokens * o + u.cacheReadTokens * cr + u.cacheWriteTokens * cw) / 1e6;
}
