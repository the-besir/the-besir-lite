import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { channelsUpTo, type ChannelKey } from '@lite/shared';
import { lastWeek } from '../ai/ai-handlers';
import { AiQueue } from '../ai/ai-queue.service';
import { allowsAutoReply, allowsChannel, autoReplyDue, autoReplyEligible, effectivePlan } from '../billing/limits';
import { BillingService } from '../billing/billing.service';
import { litePhase } from '../common/env';
import { kstHm } from '../common/kst';
import { InboxService } from '../inbox/inbox.service';
import { JobsService } from '../jobs/jobs.service';
import { kindFor } from '../jobs/kinds';
import { leastLoaded, OFFLINE_ALERT_MS, staleWorkers } from '../jobs/lease-rules';
import { SnsService } from '../meta/sns.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PostsService } from '../posts/posts.service';
import { PrismaService } from '../prisma/prisma.service';
import { toneOf } from '../views/views';
import { RoutinesService } from './routines.service';

const DAY = 86_400_000;

/** 라이트 루틴: 언제 무엇을 (docs/PLAN.md 6.1 "서버는 무엇을 언제만 정한다") */
@Injectable()
export class LiteRoutines implements OnModuleInit {
  private readonly logger = new Logger(LiteRoutines.name);

  constructor(
    private readonly r: RoutinesService,
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly ai: AiQueue,
    private readonly sns: SnsService,
    private readonly posts: PostsService,
    private readonly inbox: InboxService,
    private readonly billing: BillingService,
    private readonly notes: NotificationsService,
  ) {}

  onModuleInit() {
    this.r.define({ key: 'collect.schedule', schedule: '*/10 * * * *', run: () => this.collect() });
    this.r.define({ key: 'collect.public', schedule: '0 6 * * *', run: () => this.publicStats() });
    this.r.define({ key: 'sns.replies', schedule: '* * * * *', run: () => this.sns.postQueued() });
    this.r.define({ key: 'posts.publish', schedule: '* * * * *', run: () => this.posts.publishDue() });
    this.r.define({ key: 'inbox.autoreply', schedule: '*/10 * * * *', run: () => this.autoReply() });
    this.r.define({ key: 'workers.reassign', schedule: '*/30 * * * *', run: () => this.reassign() });
    this.r.define({ key: 'billing.renew', schedule: '0 9 * * *', run: () => this.billing.renewDue() });
    this.r.define({ key: 'ai.summary', schedule: '0 4 * * *', run: () => this.summaries() });
    this.r.define({ key: 'ai.weekly', schedule: '0 5 * * 1', run: () => this.weekly() });
    this.r.define({ key: 'report.push', schedule: '0 9 * * 1', run: () => this.reportPush() });
    this.r.define({ key: 'meta.refresh', schedule: '0 3 * * 0', run: () => this.sns.refreshTokens() });
  }

  /** 연결마다 다음 수집 시각이 되면: 맥 채널은 *.reviews 작업, ig · th 는 서버가 바로 (요금제 collectEveryMin) */
  async collect(now = new Date()) {
    const phase = channelsUpTo(litePhase()).map((c) => c.key as string);
    const L = await this.prisma.connection.findMany({
      where: {
        status: 'connected',
        channel: { in: phase },
        OR: [{ nextCollectAt: null }, { nextCollectAt: { lte: now } }],
        store: { deletedAt: null },
      },
      include: { store: { select: { ownerId: true } } },
      take: 500,
    });
    const subs = new Map(
      (await this.prisma.subscription.findMany({ where: { userId: { in: [...new Set(L.map((c) => c.store.ownerId))] } } })).map((s) => [s.userId, s]),
    );
    let mac = 0;
    let api = 0;
    for (const c of L) {
      const plan = effectivePlan(subs.get(c.store.ownerId));
      const ch = c.channel as ChannelKey;
      await this.prisma.connection.update({
        where: { id: c.id },
        data: { nextCollectAt: new Date(now.getTime() + plan.collectEveryMin * 60_000) },
      });
      if (!allowsChannel(plan, ch)) continue;
      if (ch === 'ig' || ch === 'th') {
        if (api < 50) {
          api++;
          await this.sns.sync(c);
        }
        continue;
      }
      const kind = kindFor(ch, 'reviews');
      if (!kind) continue;
      await this.jobs.enqueue(kind, { since: c.lastSyncAt?.toISOString() ?? null }, {
        connectionId: c.id,
        storeId: c.storeId,
        priority: 3,
        dedupeKey: `reviews:${c.id}`,
      });
      mac++;
    }
    return { mac, api };
  }

  /** 매일: 플레이스 공개 지표, 네이버를 아직 연결 안 한 매장은 공개 리뷰 */
  async publicStats() {
    const L = await this.prisma.store.findMany({
      where: { deletedAt: null, placeId: { not: null } },
      include: { connections: { where: { channel: 'naver' } } },
    });
    let stats = 0;
    let reviews = 0;
    for (const s of L) {
      await this.jobs.enqueue('naver.place-stats', { storeId: s.id, placeId: s.placeId }, { storeId: s.id, priority: 4, dedupeKey: `stats:${s.id}` });
      stats++;
      if (!s.connections.some((c) => c.status === 'connected')) {
        await this.jobs.enqueue('naver.public-reviews', { storeId: s.id, placeId: s.placeId, max: 30 }, {
          storeId: s.id,
          priority: 3,
          dedupeKey: `public-reviews:${s.id}`,
        });
        reviews++;
      }
    }
    return { stats, reviews };
  }

  /** 자동 답글: 자동 답글 요금제 + 켜 둔 매장, 정한 시각에 긍정 · 별점 기준 이상만 (부정은 늘 사람이) */
  async autoReply(now = new Date()) {
    const hm = kstHm(now);
    const stores = await this.prisma.store.findMany({
      where: { deletedAt: null },
      include: { owner: { include: { subscription: true } } },
    });
    let queued = 0;
    for (const s of stores) {
      const tone = toneOf(s.tone);
      if (!tone.autoReply.enabled || !autoReplyDue(tone.autoReply.at, hm, 10)) continue;
      if (!allowsAutoReply(effectivePlan(s.owner.subscription))) continue;
      const items = await this.prisma.inboxItem.findMany({
        where: { storeId: s.id, replyStatus: 'ready', aiSentiment: 'pos', writtenAt: { gte: new Date(now.getTime() - 30 * DAY) } },
        take: 50,
      });
      for (const it of items.filter((x) => autoReplyEligible(x, tone))) {
        try {
          await this.inbox.queueReply(it, it.drafts[0], true);
          queued++;
        } catch {
          // 연결 안 된 채널은 건너뛴다
        }
      }
    }
    return { queued };
  }

  /** 1시간 넘게 끊긴 맥은 운영자에게 알리고, 6시간 넘으면 계정을 다른 맥으로 */
  async reassign(now = Date.now()) {
    const W = await this.prisma.worker.findMany({ where: { kind: 'browser' } });
    const counts = await this.prisma.connection.groupBy({ by: ['workerId'], where: { workerId: { not: null } }, _count: { _all: true } });
    const loads = W.map((w) => ({ ...w, accounts: counts.find((c) => c.workerId === w.id)?._count._all ?? 0 }));
    for (const w of loads.filter((w) => !w.revokedAt && w.lastSeenAt)) {
      const off = now - w.lastSeenAt!.getTime();
      if (off > OFFLINE_ALERT_MS && off <= OFFLINE_ALERT_MS + 30 * 60_000)
        await this.notes.notifyOperators('worker.offline', {
          title: `맥미니 ${w.name} 연결 끊김`,
          body: `1시간 넘게 응답이 없어요. 계정 ${w.accounts}개`,
          link: '/workers',
        });
    }
    const stale = staleWorkers(loads, now).filter((w) => w.accounts > 0);
    let moved = 0;
    for (const w of stale) {
      const conns = await this.prisma.connection.findMany({ where: { workerId: w.id }, select: { id: true } });
      for (const c of conns) {
        const to = leastLoaded(loads, stale.map((s) => s.id), now);
        await this.prisma.connection.update({ where: { id: c.id }, data: { workerId: to } });
        const t = loads.find((x) => x.id === to);
        if (t) t.accounts++;
        moved++;
      }
    }
    return { stale: stale.length, moved };
  }

  /** 매일 새벽: 최근 리뷰가 있는 매장 요약 */
  async summaries() {
    const L = await this.prisma.store.findMany({
      where: { deletedAt: null, items: { some: { writtenAt: { gte: new Date(Date.now() - 30 * DAY) } } } },
      select: { id: true },
    });
    for (const s of L) await this.ai.enqueue('ai.store-summary', { storeId: s.id }, { storeId: s.id, dedupeKey: `summary:${s.id}` });
    return { stores: L.length };
  }

  /** 월요일 새벽: 지난주 리포트 */
  async weekly() {
    const week = lastWeek();
    const L = await this.prisma.store.findMany({ where: { deletedAt: null }, select: { id: true } });
    for (const s of L) await this.ai.enqueue('ai.weekly-report', { storeId: s.id, week }, { storeId: s.id, dedupeKey: `weekly:${s.id}:${week}` });
    return { stores: L.length, week };
  }

  /** 월요일 아침: 리포트가 준비된 사장님께 푸시 */
  async reportPush() {
    const week = lastWeek();
    const L = await this.prisma.report.findMany({ where: { week }, include: { store: { select: { ownerId: true, name: true } } } });
    for (const r of L)
      await this.notes.notify(r.store.ownerId, 'report.weekly', {
        title: `${r.store.name} 주간 리포트`,
        body: r.title,
        link: `/analytics/reports/${r.id}`,
      });
    return { sent: L.length };
  }
}
