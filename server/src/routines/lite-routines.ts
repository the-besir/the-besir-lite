import { isReviewEmail } from '../core/account.service';
import { BadRequestException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Prisma, type Connection, type Job } from '@prisma/client';
import { CHANNELS, channelsUpTo, DELIVERY_REVIEWS, hasDeliveryReviews, type ChannelKey } from '@lite/shared';
import { lastWeek } from '../ai/ai-handlers';
import { AiQueue } from '../ai/ai-queue.service';
import { allowsAutoReply, allowsChannel, autoReplyDue, autoReplyEligible, deliveryAutoReplyEligible, effectivePlan } from '../billing/limits';
import { BillingService } from '../billing/billing.service';
import { litePhase } from '../common/env';
import { kstHm } from '../common/kst';
import { InboxService } from '../inbox/inbox.service';
import { COMMENT_AUTO_LATE, COMMENT_AUTO_MIN, COMMENT_AUTO_SPAN, commentAutoDue, isQuestion } from '../inbox/comment-auto';
import { AiPlanner } from '../ai/ai-planner.service';
import { JobsService } from '../jobs/jobs.service';
import { kindFor } from '../jobs/kinds';
import { leastLoaded, OFFLINE_ALERT_MS, staleWorkers } from '../jobs/lease-rules';
import { SnsService } from '../meta/sns.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PostsService } from '../posts/posts.service';
import { PrismaService } from '../prisma/prisma.service';
import { toneOf } from '../views/views';
import { SalesService } from '../sales/sales.service';
import { RoutinesService } from './routines.service';

const DAY = 86_400_000;
/** 수집 간격 (요금제와 상관없이 모두 같다). 인스타 · 스레드는 Meta API 라 자주, 맥미니 브라우저 채널은 1시간 */
export const SNS_COLLECT_MIN = 15;
/** 댓글 자동 답글을 켠 매장은 더 자주 (루틴이 10분마다라 9분으로 두면 10분마다 돈다) */
export const SNS_COLLECT_AUTO_MIN = 9;
export const MAC_COLLECT_MIN = 60;
/** '지금 가져오기' 버튼: 매장 · 종류마다 이 간격 안에는 한 번만 */
const COLLECT_NOW_COOLDOWN_MS = 60_000;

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
    private readonly sales: SalesService,
    private readonly planner: AiPlanner,
  ) {}

  onModuleInit() {
    this.r.define({ key: 'collect.schedule', schedule: '*/10 * * * *', run: () => this.collect() });
    // 배달앱 매출: 10분마다 어제 ~ 오늘 + 3년 채우기 이어 가기, 매일 새벽 지난 주 다시 읽기(정산 반영)
    this.r.define({ key: 'sales.collect', schedule: '*/10 * * * *', run: () => this.sales.schedule() });
    this.r.define({ key: 'sales.recheck', schedule: '40 4 * * *', run: () => this.sales.recheck() });
    this.r.define({ key: 'collect.public', schedule: '0 6 * * *', run: () => this.publicStats() });
    this.r.define({ key: 'sns.replies', schedule: '* * * * *', run: () => this.sns.postQueued() });
    this.r.define({ key: 'posts.publish', schedule: '* * * * *', run: () => this.posts.publishDue() });
    this.r.define({ key: 'inbox.autoreply', schedule: '*/10 * * * *', run: () => this.autoReply() });
    this.r.define({ key: 'inbox.comment-autoreply', schedule: '*/5 * * * *', run: () => this.commentAutoReply() });
    this.r.define({ key: 'connections.login-watch', schedule: '* * * * *', run: () => this.loginWatch() });
    this.r.define({ key: 'workers.reassign', schedule: '*/30 * * * *', run: () => this.reassign() });
    this.r.define({ key: 'billing.renew', schedule: '0 9 * * *', run: () => this.billing.renewDue() });
    this.r.define({ key: 'ai.summary', schedule: '0 4 * * *', run: () => this.summaries() });
    this.r.define({ key: 'ai.weekly', schedule: '0 5 * * 1', run: () => this.weekly() });
    this.r.define({ key: 'report.push', schedule: '0 9 * * 1', run: () => this.reportPush() });
    this.r.define({ key: 'meta.refresh', schedule: '0 3 * * 0', run: () => this.sns.refreshTokens() });
  }

  /** 연결마다 다음 수집 시각이 되면: 맥 채널은 *.reviews 작업, ig · th 는 서버가 바로 (간격은 SNS_COLLECT_MIN · MAC_COLLECT_MIN) */
  async collect(now = new Date()) {
    // 배달앱 리뷰는 단계와 상관없이 (매출처럼 연결되면 바로)
    const phase = [...new Set([...channelsUpTo(litePhase()).map((c) => c.key as string), ...DELIVERY_REVIEWS])];
    const L = await this.prisma.connection.findMany({
      where: {
        status: 'connected',
        channel: { in: phase },
        OR: [{ nextCollectAt: null }, { nextCollectAt: { lte: now } }],
        store: { deletedAt: null },
      },
      include: { store: { select: { ownerId: true, tone: true } } },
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
      if (!allowsChannel(plan, ch)) {
        await this.prisma.connection.update({ where: { id: c.id }, data: { nextCollectAt: new Date(now.getTime() + MAC_COLLECT_MIN * 60_000) } });
        continue;
      }
      if ((ch === 'ig' || ch === 'th') && api >= 50) continue; // 다음 차례에
      const r = await this.collectOne(c, now, toneOf(c.store.tone).commentAutoReply.enabled ? SNS_COLLECT_AUTO_MIN : SNS_COLLECT_MIN);
      if (r.sns) api++;
      else if (r.queued) mac++;
    }
    return { mac, api };
  }

  /** 연결 하나 수집: ig · th 는 바로, 맥 채널은 *.reviews 작업 (같은 연결의 작업이 이미 있으면 하나로) */
  private async collectOne(c: Connection, now = new Date(), snsMin = SNS_COLLECT_MIN) {
    const ch = c.channel as ChannelKey;
    const sns = ch === 'ig' || ch === 'th';
    await this.prisma.connection.update({
      where: { id: c.id },
      data: { nextCollectAt: new Date(now.getTime() + (sns ? snsMin : MAC_COLLECT_MIN) * 60_000) },
    });
    if (sns) {
      const r = await this.sns.sync(c);
      return { sns: true, comments: r.comments, error: r.error, queued: false };
    }
    const kind = kindFor(ch, 'reviews');
    if (!kind) return { sns: false, comments: 0, error: null, queued: false };
    // 배달앱은 lastSyncAt 이 10분마다 매출로 바뀌어서, 받은 마지막 리뷰 3일 전부터 (없으면 전부)
    const since = hasDeliveryReviews(ch) ? await this.lastReviewSince(c.storeId, ch) : (c.lastSyncAt?.toISOString() ?? null);
    await this.jobs.enqueue(kind, { since }, {
      connectionId: c.id,
      storeId: c.storeId,
      priority: 2,
      dedupeKey: `reviews:${c.id}`,
    });
    return { sns: false, comments: 0, error: null, queued: true };
  }

  private async lastReviewSince(storeId: string, channel: string) {
    const last = await this.prisma.inboxItem.findFirst({ where: { storeId, channel, kind: 'review' }, orderBy: { writtenAt: 'desc' }, select: { writtenAt: true } });
    return last ? new Date(last.writtenAt.getTime() - 3 * 86_400_000).toISOString() : null;
  }

  /** '지금 가져오기' (리뷰함 · 댓글함 버튼). 댓글은 바로 가져오고, 리뷰는 맥미니에 맡긴다 */
  private readonly lastNow = new Map<string, number>();
  async collectNow(storeId: string, kind: 'review' | 'comment') {
    const k = `${storeId}:${kind}`;
    const last = this.lastNow.get(k) ?? 0;
    if (Date.now() - last < COLLECT_NOW_COOLDOWN_MS) {
      const sec = Math.ceil((COLLECT_NOW_COOLDOWN_MS - (Date.now() - last)) / 1000);
      throw new BadRequestException(`방금 가져왔어요. ${sec}초 뒤에 다시 눌러 주세요.`);
    }
    this.lastNow.set(k, Date.now());
    // 심사 계정 매장은 시험 데이터라 바깥에서 가져오지 않는다
    const owner = await this.prisma.store.findUnique({ where: { id: storeId }, select: { owner: { select: { email: true } } } });
    if (isReviewEmail(owner?.owner?.email)) return { connections: 0, comments: 0, queued: 0, errors: [] as string[] };
    const phase = [...new Set([...channelsUpTo(litePhase()).map((c) => c.key as string), ...DELIVERY_REVIEWS])];
    const L = await this.prisma.connection.findMany({
      where: { storeId, status: 'connected', channel: { in: phase.filter((c) => (kind === 'comment') === (c === 'ig' || c === 'th')) } },
    });
    let comments = 0;
    let queued = 0;
    const errors: string[] = [];
    for (const c of L) {
      const r = await this.collectOne(c);
      comments += r.comments;
      if (r.queued) queued++;
      if (r.error) errors.push(`${c.channel === 'th' ? '스레드' : c.channel === 'ig' ? '인스타' : c.channel}: ${r.error}`);
    }
    return { connections: L.length, comments, queued, errors };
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

  /**
   * 댓글 자동 답글 (인스타 · 스레드): 켜 둔 매장만, 댓글이 달린 뒤 50 ~ 60분(댓글마다 다르게)에 AI 초안 첫 번째로 단다.
   * 켠 시각 전 댓글 · 3시간 넘게 늦은 댓글 · 사실을 묻는 질문 · 앱에서 이미 답한 댓글은 건너뛴다.
   * 여기서는 등록 대기(queued)로만 바꾸고 올리기는 sns.replies(1분마다)가 한다.
   */
  async commentAutoReply(now = new Date()) {
    const t = now.getTime();
    const stores = (
      await this.prisma.store.findMany({
        where: { deletedAt: null },
        select: { id: true, tone: true, owner: { select: { subscription: true } } },
      })
    ).filter((s) => toneOf(s.tone).commentAutoReply.enabled && allowsAutoReply(effectivePlan(s.owner.subscription)));
    let queued = 0;
    let skipped = 0;
    let waiting = 0;
    for (const s of stores) {
      const since = toneOf(s.tone).commentAutoReply.since;
      const L = await this.prisma.inboxItem.findMany({
        where: {
          storeId: s.id,
          channel: { in: ['ig', 'th'] },
          kind: 'comment',
          replyStatus: { in: ['none', 'drafting', 'ready'] },
          writtenAt: { gte: new Date(t - COMMENT_AUTO_MIN - COMMENT_AUTO_SPAN - COMMENT_AUTO_LATE), lte: new Date(t - COMMENT_AUTO_MIN) },
        },
        orderBy: { writtenAt: 'asc' },
        take: 50,
      });
      // 질문 댓글은 사장님이 직접 답한다
      const due = L.filter((x) => commentAutoDue(x.id, x.writtenAt, t, since) && !isQuestion(x.body));
      let needDraft = false;
      for (const it of due) {
        // 초안이 아직이면 다음 차례에 (초안이 아예 없으면 만들게 한다)
        if (it.replyStatus !== 'ready' || !it.drafts.length) {
          waiting++;
          if (it.replyStatus === 'none' && !it.drafts.length) needDraft = true;
          continue;
        }
        const c = await this.sns.connectionFor(s.id, it.channel as 'ig' | 'th');
        const o = this.sns.oauthOf(c);
        if (!o) {
          skipped++;
          continue;
        }
        // 사장님이 앱에서 이미 답했으면 그 답글로 '등록됨'
        const mine = await this.sns.ownReply(it.channel as 'ig' | 'th', o, it.externalId);
        if (mine != null) {
          await this.prisma.inboxItem.updateMany({
            where: { id: it.id, replyStatus: 'ready' },
            data: { replyStatus: 'posted', replyBody: mine || it.drafts[0], replyAt: new Date(), replyError: null },
          });
          skipped++;
          continue;
        }
        // 그 사이 사장님이 직접 등록했으면 건너뛴다 (한 번만 잡는다)
        const r = await this.prisma.inboxItem.updateMany({
          where: { id: it.id, replyStatus: 'ready' },
          data: { replyStatus: 'queued', replyBody: it.drafts[0], replyError: null, replyAuto: true },
        });
        if (r.count) queued++;
      }
      if (needDraft) await this.planner.afterCollect(s.id).catch(() => undefined);
    }
    return { stores: stores.length, queued, skipped, waiting };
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
      // 네이버 등: '좋은 리뷰 자동 답글' + 정한 시각. 배달앱: '배달앱 리뷰 자동 답글'(기본 꺼짐)을 켰을 때만, 10분마다
      const main = tone.autoReply.enabled && autoReplyDue(tone.autoReply.at, hm, 10);
      const delivery = tone.deliveryAutoReply?.enabled === true;
      if (!main && !delivery) continue;
      if (!allowsAutoReply(effectivePlan(s.owner.subscription))) continue;
      const items = await this.prisma.inboxItem.findMany({
        // 인스타 · 스레드 댓글은 '댓글 자동 답글'(commentAutoReply, 기본 꺼짐)이 맡는다
        where: {
          storeId: s.id,
          kind: 'review',
          replyStatus: 'ready',
          aiSentiment: 'pos',
          ...(main && delivery ? {} : { channel: delivery ? { in: DELIVERY_REVIEWS } : { notIn: DELIVERY_REVIEWS } }),
          writtenAt: { gte: new Date(now.getTime() - 30 * DAY) },
        },
        take: 50,
      });
      const ok = (x: (typeof items)[number]) =>
        hasDeliveryReviews(x.channel) ? delivery && deliveryAutoReplyEligible(x, tone) : main && autoReplyEligible(x, tone);
      for (const it of items.filter(ok)) {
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

  /**
   * '로그인 중'에서 멈춘 연결 정리 (1분마다). 맥미니가 4분 안에 로그인을 시작하지 않았거나(꺼짐 · 일이 밀림)
   * 9분 안에 끝내지 못했거나, 작업이 이미 실패 · 사라졌으면 이유를 남겨 실패로 바꾸고 바로 알린다
   */
  async loginWatch(now = Date.now()) {
    const L = await this.prisma.connection.findMany({ where: { status: 'connecting' }, take: 200 });
    let failed = 0;
    for (const c of L) {
      const j = await this.prisma.job.findFirst({
        where: { connectionId: c.id, kind: { endsWith: '.login' } },
        orderBy: { createdAt: 'desc' },
      });
      const why = loginStuckReason(j, c.updatedAt, now);
      if (!why) continue;
      await this.jobs.cancelForConnection(c.id, why);
      await this.prisma.connection.update({ where: { id: c.id }, data: { status: 'error', error: why, challenge: Prisma.DbNull } });
      await this.notes.notifyStoreOwner(c.storeId, 'connection.failed', {
        title: `${CHANNELS[c.channel as ChannelKey]?.label ?? c.channel} 로그인에 실패했어요`,
        body: why,
        link: '/settings/connections',
      });
      failed++;
    }
    return { connecting: L.length, failed };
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

const MIN = 60_000;
/** 로그인이 멈췄으면 사장님께 보여 줄 이유, 아니면 null (순수 함수) */
export function loginStuckReason(
  j: Pick<Job, 'state' | 'createdAt' | 'startedAt' | 'error'> | null,
  connUpdatedAt: Date,
  now: number,
): string | null {
  if (!j || j.state === 'done' || j.state === 'canceled')
    return now - connUpdatedAt.getTime() > 3 * MIN ? '로그인 작업이 멈췄어요. 다시 시도해 주세요.' : null;
  if (j.state === 'failed') return j.error ? `로그인에 실패했어요: ${j.error.slice(0, 200)}` : '로그인에 실패했어요. 다시 시도해 주세요.';
  if (j.state === 'queued' && now - j.createdAt.getTime() > 4 * MIN)
    return '맥미니가 로그인을 시작하지 못했어요. 맥미니가 꺼져 있거나 일이 밀려 있어요. 잠시 뒤 다시 시도해 주세요.';
  if (j.state === 'leased' && now - (j.startedAt ?? j.createdAt).getTime() > 9 * MIN)
    return '로그인이 9분 안에 끝나지 않았어요. 다시 시도해 주세요.';
  return null;
}
