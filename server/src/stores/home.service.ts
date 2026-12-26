import { Injectable } from '@nestjs/common';
import type { Analytics, HomeSummary, HomeTask, Sentiment } from '@lite/shared';
import { CHANNELS, type ChannelKey } from '@lite/shared';
import type { AuthUser } from '../auth/auth.types';
import { StoreAccess } from '../auth/store-access';
import { dbDate, kstDate, lastDays } from '../common/kst';
import { AccountService } from '../core/account.service';
import { PrismaService } from '../prisma/prisma.service';
import { SalesService } from '../sales/sales.service';

const TODO = ['none', 'drafting', 'ready', 'failed'] as const;
const DAY = 86_400_000;
const avg = (L: number[]) => (L.length ? Math.round((L.reduce((a, b) => a + b, 0) / L.length) * 10) / 10 : null);

/** 홈 · 분석 화면 */
@Injectable()
export class HomeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccess,
    private readonly account: AccountService,
    private readonly sales: SalesService,
  ) {}

  private summaryOf(v: unknown) {
    const o = (v ?? {}) as { praise?: string[]; complaints?: string[]; todo?: string[]; updatedAt?: string };
    return {
      praise: o.praise ?? [],
      complaints: o.complaints ?? [],
      todo: o.todo ?? [],
      updatedAt: o.updatedAt ?? null,
    };
  }

  /** 채널 지표 최신값과 7일 전 값 */
  private async metric(storeId: string, channel: string, field: 'rating' | 'followers') {
    const L = await this.prisma.metricDaily.findMany({
      where: { storeId, channel, [field]: { not: null } },
      orderBy: { date: 'desc' },
      take: 14,
    });
    const now = L[0]?.[field] ?? null;
    const weekAgo = L.find((m) => m.date.getTime() <= dbDate(kstDate(new Date(Date.now() - 7 * DAY))).getTime())?.[field] ?? null;
    return { value: now, delta7d: now != null && weekAgo != null ? Math.round((now - weekAgo) * 10) / 10 : null };
  }

  async home(u: AuthUser, storeId: string): Promise<HomeSummary> {
    const store = await this.access.store(u, storeId);
    const now = Date.now();
    const [todo, todoNeg, r7, rPrev, conns, sub, lastPost, weekItems, todoComments] = await Promise.all([
      this.prisma.inboxItem.count({ where: { storeId, replyStatus: { in: [...TODO] } } }),
      this.prisma.inboxItem.count({ where: { storeId, replyStatus: { in: [...TODO] }, aiSentiment: 'neg' } }),
      this.prisma.inboxItem.count({ where: { storeId, kind: 'review', writtenAt: { gte: new Date(now - 7 * DAY) } } }),
      this.prisma.inboxItem.count({ where: { storeId, kind: 'review', writtenAt: { gte: new Date(now - 14 * DAY), lt: new Date(now - 7 * DAY) } } }),
      this.prisma.connection.findMany({ where: { storeId } }),
      this.account.subscriptionView(store.ownerId),
      this.prisma.post.findFirst({ where: { storeId, status: { in: ['done', 'partial'] } }, orderBy: { publishedAt: 'desc' } }),
      this.prisma.inboxItem.findMany({
        where: { storeId, kind: 'review', writtenAt: { gte: new Date(now - 7 * DAY) } },
        select: { writtenAt: true, rating: true },
      }),
      this.prisma.inboxItem.count({ where: { storeId, kind: 'comment', replyStatus: { in: [...TODO] } } }),
    ]);
    let rating = await this.metric(storeId, 'naver', 'rating');
    if (rating.value == null) {
      const L = await this.prisma.inboxItem.findMany({ where: { storeId, rating: { not: null } }, select: { rating: true }, take: 200, orderBy: { writtenAt: 'desc' } });
      rating = { value: avg(L.map((x) => x.rating!)), delta7d: null };
    }
    const followers = await this.metric(storeId, 'ig', 'followers');

    const tasks: HomeTask[] = [];
    for (const c of conns.filter((c) => c.status === 'challenge'))
      tasks.push({ id: `challenge:${c.id}`, kind: 'challenge', title: `${CHANNELS[c.channel as ChannelKey]?.short ?? c.channel} 추가 인증`, detail: '앱에서 인증을 마쳐 주세요 (4분 안에)', href: `/settings/connections/${c.id}` });
    for (const c of conns.filter((c) => c.status === 'needs_login' || c.status === 'error'))
      tasks.push({ id: `connect:${c.id}`, kind: 'connect', title: `${CHANNELS[c.channel as ChannelKey]?.short ?? c.channel} 다시 연결`, detail: c.error ?? '로그인이 풀렸어요', href: '/settings/connections' });
    if (!conns.some((c) => c.channel === 'naver' && c.status !== 'none'))
      tasks.push({ id: 'connect:naver', kind: 'connect', title: '네이버 연결하기', detail: '연결하면 리뷰에 바로 답글을 달 수 있어요', href: '/settings/connections' });
    if (todoNeg) tasks.push({ id: 'reply_neg', kind: 'reply_neg', title: `불만 리뷰 ${todoNeg}개`, detail: '먼저 답해 주세요', href: '/inbox?sentiment=neg' });
    const todoReviews = todo - todoComments;
    if (todoReviews - todoNeg > 0) tasks.push({ id: 'reply', kind: 'reply', title: `답 안 한 리뷰 ${todoReviews - todoNeg}개`, detail: 'AI 초안이 준비돼 있어요', href: '/inbox' });
    if (todoComments > 0) tasks.push({ id: 'reply_comment', kind: 'reply', title: `답 안 한 댓글 ${todoComments}개`, detail: '인스타 · 스레드 댓글에 답해 주세요', href: '/comments' });
    if (sub.status === 'past_due') tasks.push({ id: 'billing', kind: 'billing', title: '결제가 실패했어요', detail: '결제수단을 확인해 주세요', href: '/settings/billing' });
    const plan = await this.account.plan(store.ownerId);
    if (plan.sns && (!lastPost?.publishedAt || now - lastPost.publishedAt.getTime() > 7 * DAY))
      tasks.push({ id: 'post', kind: 'post', title: '이번 주 게시물 올리기', detail: '사진 한 장이면 AI 가 글을 써 드려요', href: '/posts/new' });

    const s = this.summaryOf(store.summary);
    return {
      storeId,
      todo,
      todoNeg,
      rating,
      reviews7d: r7,
      reviewsDelta: r7 - rPrev,
      followers,
      // 배달앱 매출 (나중에 포스도 같은 표로)
      salesYesterday: await this.sales.yesterday(storeId),
      tasks,
      highlights: { praise: s.praise, complaints: s.complaints },
      week: lastDays(7).map((date) => {
        const L = weekItems.filter((x) => kstDate(x.writtenAt) === date);
        return { date, reviews: L.length, rating: avg(L.flatMap((x) => (x.rating != null ? [x.rating] : []))) };
      }),
    };
  }

  async analytics(u: AuthUser, storeId: string, days: number): Promise<Analytics> {
    const store = await this.access.store(u, storeId);
    days = Math.min(365, Math.max(7, days || 30));
    const since = new Date(Date.now() - days * DAY);
    const [items, metrics, reports] = await Promise.all([
      this.prisma.inboxItem.findMany({
        where: { storeId, writtenAt: { gte: since } },
        select: { writtenAt: true, rating: true, kind: true, aiSentiment: true, aiTopics: true, replyStatus: true, replyAt: true },
      }),
      this.prisma.metricDaily.findMany({ where: { storeId, channel: { in: ['ig', 'th'] }, date: { gte: dbDate(kstDate(since)) } } }),
      this.prisma.report.findMany({ where: { storeId }, orderBy: { week: 'desc' }, take: 12 }),
    ]);
    const sentiment: Record<Sentiment, number> = { pos: 0, neg: 0, mix: 0, neu: 0 };
    const topics = new Map<string, { pos: number; neg: number }>();
    for (const x of items) {
      const s = x.aiSentiment as Sentiment | null;
      if (s && s in sentiment) sentiment[s]++;
      for (const t of x.aiTopics) {
        const v = topics.get(t) ?? { pos: 0, neg: 0 };
        if (s === 'neg' || s === 'mix') v.neg++;
        else if (s === 'pos') v.pos++;
        topics.set(t, v);
      }
    }
    const replied = items.filter((x) => x.replyStatus === 'posted');
    const hours = replied.flatMap((x) => (x.replyAt && x.replyAt > x.writtenAt ? [(x.replyAt.getTime() - x.writtenAt.getTime()) / 3600_000] : []));
    const dates = lastDays(days);
    const byDate = new Map<string, { r: number[]; n: number }>();
    for (const x of items.filter((x) => x.kind === 'review')) {
      const d = kstDate(x.writtenAt);
      const v = byDate.get(d) ?? { r: [], n: 0 };
      v.n++;
      if (x.rating != null) v.r.push(x.rating);
      byDate.set(d, v);
    }
    const met = (ch: string, d: string) => metrics.find((m) => m.channel === ch && kstDate(m.date) === d)?.followers ?? null;
    return {
      storeId,
      days,
      sentiment,
      topics: [...topics.entries()]
        .map(([topic, v]) => ({ topic, ...v }))
        .sort((a, b) => b.pos + b.neg - (a.pos + a.neg))
        .slice(0, 12),
      ratingTrend: dates.map((date) => ({ date, rating: avg(byDate.get(date)?.r ?? []), reviews: byDate.get(date)?.n ?? 0 })),
      followerTrend: dates.map((date) => ({ date, ig: met('ig', date), th: met('th', date) })),
      summary: this.summaryOf(store.summary),
      replyRate: items.length ? Math.round((replied.length / items.length) * 1000) / 10 : 0,
      avgReplyHours: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
      reports: reports.map((r) => ({ id: r.id, week: r.week, title: r.title })),
    };
  }
}
