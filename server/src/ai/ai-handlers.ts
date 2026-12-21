import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { InboxChannel } from '@lite/shared';
import type { Job } from '@prisma/client';
import { kstMonday } from '../common/kst';
import { AccountService } from '../core/account.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { toneOf } from '../views/views';
import { AiQueue, WAIT_MS, type AiFile, type AiOut } from './ai-queue.service';
import { CAPTION_SCHEMA, captionInput, captionInstructions, parseCaptions } from './prompts/caption';
import { LABEL_SCHEMA, labelInput, labelInstructions, parseLabels } from './prompts/label';
import {
  REPLY_SCHEMA,
  parseDraftBatch,
  replyInput,
  replyInstructions,
  type ReplyIn,
  type StoreCtx,
} from './prompts/reply';
import {
  REPORT_SCHEMA,
  SUMMARY_SCHEMA,
  parseReport,
  parseSummary,
  reportInstructions,
  summaryInstructions,
} from './prompts/summary';

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const OUTPUT_NOTE = '\n\n실행 환경: 도구를 쓰지 않는다. 파일을 만들거나 명령을 실행하지 않는다. 답은 JSON 만.';

/** ai.* 작업 종류마다: 무엇을 묻고, 답을 어디에 저장할지 (9.1) */
@Injectable()
export class AiHandlers implements OnModuleInit {
  private readonly logger = new Logger(AiHandlers.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiQueue,
    private readonly notes: NotificationsService,
    private readonly account: AccountService,
  ) {}

  private async storeCtx(storeId: string): Promise<(StoreCtx & { address: string; ownerId: string; badAlert: boolean }) | null> {
    const s = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!s || s.deletedAt) return null;
    const recent = await this.prisma.inboxItem.findMany({
      where: { storeId, replyStatus: 'posted', replyBody: { not: null } },
      orderBy: { replyAt: 'desc' },
      take: 8,
      select: { replyBody: true },
    });
    const plan = await this.account.plan(s.ownerId);
    const tone = toneOf(s.tone);
    const tpl = tone.templateId
      ? await this.prisma.toneTemplate.findFirst({ where: { id: tone.templateId, active: true } })
      : null;
    return {
      name: s.name,
      industry: s.industry,
      tone,
      toneTpl: tpl ? { name: tpl.name, guide: tpl.guide, samples: tpl.samples, emoji: tpl.emoji } : null,
      recent: recent.map((r) => r.replyBody!).filter(Boolean),
      address: s.address,
      ownerId: s.ownerId,
      badAlert: plan.badReviewAlert,
    };
  }

  onModuleInit() {
    // ───────── 답글 초안 (매장별 최대 10건)
    this.ai.register('ai.reply-draft', {
      build: async (p) => {
        const ids = (p.itemIds ?? []) as string[];
        const items = await this.prisma.inboxItem.findMany({
          where: { id: { in: ids }, replyStatus: { in: ['none', 'drafting'] }, drafts: { isEmpty: true } },
        });
        const ctx = await this.storeCtx(p.storeId);
        if (!items.length || !ctx) return null;
        const L: ReplyIn[] = items.map((x) => ({
          i: ids.indexOf(x.id),
          channel: x.channel as InboxChannel,
          rating: x.rating,
          body: x.body,
          visitCount: x.visitCount,
          tags: x.tags,
          postCaption: x.postCaption,
        }));
        return {
          system: replyInstructions(ctx) + OUTPUT_NOTE,
          prompt: replyInput(ctx, L),
          schema: REPLY_SCHEMA,
          effort: 'low',
        };
      },
      finish: async (p, out) => {
        const ids = (p.itemIds ?? []) as string[];
        const items = await this.prisma.inboxItem.findMany({ where: { id: { in: ids } } });
        const tone = toneOf((await this.prisma.store.findUnique({ where: { id: p.storeId } }))?.tone);
        const got = parseDraftBatch(
          out.text,
          items.map((x) => ({ i: ids.indexOf(x.id), channel: x.channel as InboxChannel })),
          tone.bannedWords,
        );
        if (!got.size && items.some((x) => !x.drafts.length)) throw new Error('초안이 하나도 없어요');
        let n = 0;
        for (const x of items) {
          const ds = got.get(ids.indexOf(x.id));
          if (ds?.length) {
            n++;
            await this.prisma.inboxItem.update({
              where: { id: x.id },
              data: {
                drafts: ds,
                draftedAt: new Date(),
                ...(['none', 'drafting'].includes(x.replyStatus) ? { replyStatus: 'ready' } : {}),
              },
            });
          } else if (x.replyStatus === 'drafting')
            await this.prisma.inboxItem.update({ where: { id: x.id }, data: { replyStatus: 'none' } });
        }
        return { units: n, storeId: p.storeId, data: { drafted: n } };
      },
      failed: async (p) => {
        await this.prisma.inboxItem.updateMany({
          where: { id: { in: (p.itemIds ?? []) as string[] }, replyStatus: 'drafting' },
          data: { replyStatus: 'none' },
        });
      },
    });

    // ───────── 다시 써 줘 (1건, 사람이 기다림)
    this.ai.register('ai.reply-redo', {
      build: async (p) => {
        const x = await this.prisma.inboxItem.findUnique({ where: { id: p.itemId } });
        const ctx = x && (await this.storeCtx(x.storeId));
        if (!x || !ctx) return null;
        // 지금 초안과 다르게 쓰도록 최근 답글 칸에 같이 넣는다
        const c2 = { ...ctx, recent: [...x.drafts, ...ctx.recent] };
        return {
          system: replyInstructions(c2, { hint: p.hint }) + OUTPUT_NOTE,
          prompt: replyInput(c2, [
            { i: 0, channel: x.channel as InboxChannel, rating: x.rating, body: x.body, visitCount: x.visitCount, tags: x.tags, postCaption: x.postCaption },
          ]),
          schema: REPLY_SCHEMA,
          effort: 'low',
        };
      },
      finish: async (p, out) => {
        const x = await this.prisma.inboxItem.findUniqueOrThrow({ where: { id: p.itemId } });
        const tone = toneOf((await this.prisma.store.findUnique({ where: { id: x.storeId } }))?.tone);
        const ds = parseDraftBatch(out.text, [{ i: 0, channel: x.channel as InboxChannel }], tone.bannedWords).get(0);
        if (!ds?.length) throw new Error('초안이 없어요');
        await this.prisma.inboxItem.update({
          where: { id: x.id },
          data: {
            drafts: ds,
            draftedAt: new Date(),
            ...(['none', 'drafting', 'failed'].includes(x.replyStatus) ? { replyStatus: 'ready' } : {}),
          },
        });
        return { units: 1, storeId: x.storeId, data: { drafts: ds } };
      },
    });

    // ───────── 분류 (매장별 최대 50건)
    this.ai.register('ai.review-label', {
      build: async (p) => {
        const ids = (p.itemIds ?? []) as string[];
        const items = await this.prisma.inboxItem.findMany({ where: { id: { in: ids }, labeledAt: null } });
        const s = await this.prisma.store.findUnique({ where: { id: p.storeId } });
        if (!items.length || !s) return null;
        return {
          system: labelInstructions(s.industry) + OUTPUT_NOTE,
          prompt: labelInput(items.map((x) => ({ i: ids.indexOf(x.id), rating: x.rating, body: x.body }))),
          schema: LABEL_SCHEMA,
          effort: 'low',
        };
      },
      finish: async (p, out) => {
        const ids = (p.itemIds ?? []) as string[];
        const labels = parseLabels(out.text, ids.length);
        if (!labels.length) throw new Error('분류가 없어요');
        const newNeg: string[] = [];
        for (const l of labels) {
          const id = ids[l.i];
          const cur = await this.prisma.inboxItem.findUnique({ where: { id }, select: { rating: true, aiSentiment: true, body: true } });
          if (!cur) continue;
          await this.prisma.inboxItem.update({
            where: { id },
            data: { aiSentiment: l.s, aiTopics: l.t, aiNote: l.n, labeledAt: new Date() },
          });
          // 별점 3점 이하는 수집 때 이미 알렸다
          if (l.s === 'neg' && !cur.aiSentiment && (cur.rating == null || cur.rating > 3)) newNeg.push(cur.body);
        }
        const ctx = newNeg.length ? await this.storeCtx(p.storeId) : null;
        if (ctx?.badAlert)
          await this.notes.notify(ctx.ownerId, 'review.bad', {
            title: `불만 리뷰 ${newNeg.length}건`,
            body: newNeg[0].slice(0, 80),
            link: `/inbox?sentiment=neg`,
          });
        return { units: 0, storeId: p.storeId, data: { labeled: labels.length } };
      },
    });

    // ───────── 게시글 3안 (사람이 기다림, 사진 포함)
    this.ai.register('ai.post-write', {
      build: async (p) => {
        const ctx = await this.storeCtx(p.storeId);
        if (!ctx) return null;
        const media = ((p.media ?? []) as string[]).slice(0, 4);
        const files: AiFile[] = media.flatMap((url, i) => {
          const ext = /\.(\w+)(?:\?|$)/.exec(url)?.[1]?.toLowerCase() ?? 'jpg';
          const mime = MIME[ext];
          return mime ? [{ name: `photo-${i + 1}.${ext}`, mime, url }] : [];
        });
        return {
          system: captionInstructions(ctx) + OUTPUT_NOTE,
          prompt: captionInput(p.memo ?? '', p.channels ?? [], files.length),
          schema: CAPTION_SCHEMA,
          effort: 'medium',
          files,
        };
      },
      finish: async (p, out, job) => {
        const drafts = parseCaptions(out.text);
        if (!drafts.length) throw new Error('게시글 안이 없어요');
        if (Date.now() - job.createdAt.getTime() > WAIT_MS && job.userId)
          await this.notes.notify(job.userId, 'post.ready', {
            title: '게시글 3안이 준비됐어요',
            body: drafts[0].caption.slice(0, 60),
            link: `/posts/new?job=${job.id}`,
          });
        return { units: 1, storeId: p.storeId, data: drafts };
      },
      failed: async (_p, _e, job) => {
        if (job.userId && Date.now() - job.createdAt.getTime() > WAIT_MS)
          await this.notes.notify(job.userId, 'post.failed', {
            title: '게시글을 만들지 못했어요',
            body: '잠시 뒤 다시 시도해 주세요.',
            link: '/posts/new',
          });
      },
    });

    // ───────── 매장 요약 (매일 새벽)
    this.ai.register('ai.store-summary', {
      build: async (p) => {
        const s = await this.prisma.store.findUnique({ where: { id: p.storeId } });
        if (!s) return null;
        const data = await this.reviewStats(p.storeId, 30);
        if (data.n < 3) return null;
        return {
          system: summaryInstructions(s.industry) + OUTPUT_NOTE,
          prompt: JSON.stringify(data),
          schema: SUMMARY_SCHEMA,
          effort: 'medium',
        };
      },
      finish: async (p, out) => {
        const r = parseSummary(out.text);
        if (!r) throw new Error('요약이 없어요');
        await this.prisma.store.update({
          where: { id: p.storeId },
          data: { summary: J({ ...r, updatedAt: new Date().toISOString() }) },
        });
        return { storeId: p.storeId, data: r };
      },
    });

    // ───────── 주간 리포트 (월요일 새벽)
    this.ai.register('ai.weekly-report', {
      build: async (p) => {
        const s = await this.prisma.store.findUnique({ where: { id: p.storeId } });
        if (!s) return null;
        const data = await this.weekStats(p.storeId, p.week);
        return {
          system: reportInstructions(s.industry) + OUTPUT_NOTE,
          prompt: JSON.stringify(data),
          schema: REPORT_SCHEMA,
          effort: 'medium',
        };
      },
      finish: async (p, out) => {
        const r = parseReport(out.text);
        if (!r) throw new Error('리포트가 없어요');
        const stats = await this.weekStats(p.storeId, p.week);
        await this.prisma.report.upsert({
          where: { storeId_week: { storeId: p.storeId, week: p.week } },
          create: { storeId: p.storeId, week: p.week, title: r.title, body: J({ ...r, stats: stats.숫자 }) },
          update: { title: r.title, body: J({ ...r, stats: stats.숫자 }) },
        });
        return { storeId: p.storeId, data: r };
      },
    });

    // ───────── 가입 전 체험: 공개 리뷰 몇 개 → 분류 + 초안 (대기열 맨 뒤)
    this.ai.register('ai.trial', {
      build: (p) => {
        const reviews = ((p.reviews ?? []) as { rating?: number; body: string }[]).slice(0, 5);
        if (!reviews.length) return Promise.resolve(null);
        const ctx: StoreCtx = { name: p.name ?? '우리 매장', industry: p.industry ?? 'etc', tone: toneOf(null), recent: [] };
        return Promise.resolve({
          system: replyInstructions(ctx) + OUTPUT_NOTE,
          prompt: replyInput(
            ctx,
            reviews.map((r, i) => ({ i, channel: 'naver' as const, rating: r.rating ?? null, body: r.body })),
          ),
          schema: REPLY_SCHEMA,
          effort: 'low',
        });
      },
      finish: (p, out: AiOut) => {
        const reviews = ((p.reviews ?? []) as unknown[]).slice(0, 5);
        const got = parseDraftBatch(out.text, reviews.map((_, i) => ({ i, channel: 'naver' as const })));
        if (!got.size) return Promise.reject(new Error('초안이 없어요'));
        return Promise.resolve({ data: reviews.map((_, i) => got.get(i) ?? []) });
      },
    });
    this.logger.log('AI 작업 종류 등록');
  }

  /** 최근 n 일 리뷰 통계 · 표본 (요약용) */
  private async reviewStats(storeId: string, days: number) {
    const L = await this.prisma.inboxItem.findMany({
      where: { storeId, writtenAt: { gte: new Date(Date.now() - days * 86_400_000) } },
      orderBy: { writtenAt: 'desc' },
      take: 300,
    });
    const sent = { pos: 0, neg: 0, mix: 0, neu: 0 } as Record<string, number>;
    const topics: Record<string, [number, number]> = {};
    for (const x of L) {
      if (x.aiSentiment) sent[x.aiSentiment] = (sent[x.aiSentiment] ?? 0) + 1;
      for (const t of x.aiTopics) {
        const v = (topics[t] ??= [0, 0]);
        v[0]++;
        if (x.aiSentiment === 'neg' || x.aiSentiment === 'mix') v[1]++;
      }
    }
    return {
      n: L.length,
      기간: `최근 ${days}일`,
      감정: sent,
      주제: Object.fromEntries(Object.entries(topics).map(([k, [a, b]]) => [k, { 언급: a, 불만: b }])),
      불만요지: L.flatMap((x) => (x.aiNote ? [x.aiNote] : [])).slice(0, 30),
      표본: L.slice(0, 40).map((x) => ({ 별점: x.rating ?? undefined, 글: x.body.slice(0, 200) })),
    };
  }

  private async weekStats(storeId: string, week: string) {
    const from = new Date(`${week}T00:00:00+09:00`);
    const to = new Date(from.getTime() + 7 * 86_400_000);
    const prevFrom = new Date(from.getTime() - 7 * 86_400_000);
    const [cur, prev, posts] = await Promise.all([
      this.prisma.inboxItem.findMany({ where: { storeId, writtenAt: { gte: from, lt: to } } }),
      this.prisma.inboxItem.count({ where: { storeId, writtenAt: { gte: prevFrom, lt: from } } }),
      this.prisma.post.count({ where: { storeId, publishedAt: { gte: from, lt: to } } }),
    ]);
    const rated = cur.filter((x) => x.rating != null);
    const 숫자 = {
      리뷰댓글: cur.length,
      지난주: prev,
      평균별점: rated.length ? Math.round((rated.reduce((a, x) => a + x.rating!, 0) / rated.length) * 10) / 10 : null,
      부정: cur.filter((x) => x.aiSentiment === 'neg').length,
      답글: cur.filter((x) => x.replyStatus === 'posted').length,
      게시물: posts,
    };
    return {
      주: week,
      숫자,
      불만요지: cur.flatMap((x) => (x.aiNote ? [x.aiNote] : [])).slice(0, 20),
      표본: cur.slice(0, 30).map((x) => ({ 별점: x.rating ?? undefined, 글: x.body.slice(0, 200) })),
    };
  }
}

/** 이번 주 리포트 대상 주 (지난주 월요일) */
export const lastWeek = (now = new Date()) => kstMonday(new Date(now.getTime() - 7 * 86_400_000));
export type { Job };
