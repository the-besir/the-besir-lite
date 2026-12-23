import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { CHANNELS, josa, type InboxChannel, type InboxCounts, type InboxQuery } from '@lite/shared';
import { Prisma, type InboxItem } from '@prisma/client';
import { AiQueue } from '../ai/ai-queue.service';
import type { AuthUser } from '../auth/auth.types';
import { StoreAccess } from '../auth/store-access';
import { aiRepliesLeft } from '../billing/limits';
import { AccountService } from '../core/account.service';
import { JobsService } from '../jobs/jobs.service';
import { kindFor } from '../jobs/kinds';
import { SnsService } from '../meta/sns.service';
import { PrismaService } from '../prisma/prisma.service';
import { toItem } from '../views/views';

const TODO = ['none', 'drafting', 'ready', 'failed'] as const;
const DONE = ['queued', 'posted'] as const;

@Injectable()
export class InboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccess,
    private readonly jobs: JobsService,
    private readonly sns: SnsService,
    private readonly ai: AiQueue,
    private readonly account: AccountService,
  ) {}

  async list(u: AuthUser, storeId: string, q: InboxQuery) {
    await this.access.store(u, storeId);
    const where: Prisma.InboxItemWhereInput = { storeId };
    if (q.status === 'todo' || !q.status) where.replyStatus = { in: [...TODO] };
    else if (q.status === 'done') where.replyStatus = { in: [...DONE] };
    if (q.kind === 'review' || q.kind === 'comment') where.kind = q.kind;
    if (q.channel && q.channel !== 'all') where.channel = q.channel;
    if (q.sentiment && q.sentiment !== 'all') where.aiSentiment = q.sentiment;
    if (q.q?.trim())
      where.OR = [
        { body: { contains: q.q.trim(), mode: 'insensitive' } },
        { author: { contains: q.q.trim(), mode: 'insensitive' } },
      ];
    const items = await this.prisma.inboxItem.findMany({ where, orderBy: { writtenAt: 'desc' }, take: 200 });
    // 답 안 한 것 먼저, 그 안에서 불만 먼저
    const rank = (x: InboxItem) => ((TODO as readonly string[]).includes(x.replyStatus) ? 0 : 2) + (x.aiSentiment === 'neg' ? 0 : 1);
    items.sort((a, b) => rank(a) - rank(b) || b.writtenAt.getTime() - a.writtenAt.getTime());
    return { items: items.map(toItem), counts: await this.counts(storeId) };
  }

  async counts(storeId: string): Promise<InboxCounts> {
    const [todo, neg, by, kinds] = await Promise.all([
      this.prisma.inboxItem.count({ where: { storeId, replyStatus: { in: [...TODO] } } }),
      this.prisma.inboxItem.count({ where: { storeId, replyStatus: { in: [...TODO] }, aiSentiment: 'neg' } }),
      this.prisma.inboxItem.groupBy({ by: ['channel'], where: { storeId, replyStatus: { in: [...TODO] } }, _count: { _all: true } }),
      this.prisma.inboxItem.groupBy({ by: ['kind'], where: { storeId, replyStatus: { in: [...TODO] } }, _count: { _all: true } }),
    ]);
    const k = (x: string) => kinds.find((r) => r.kind === x)?._count._all ?? 0;
    return {
      todo,
      neg,
      byKind: { review: k('review'), comment: k('comment') },
      byChannel: Object.fromEntries(by.map((r) => [r.channel as InboxChannel, r._count._all])),
    };
  }

  /** 길이 확인 (채널 규칙) */
  private check(item: InboxItem, body: string) {
    const lim = CHANNELS[item.channel as InboxChannel]?.reply ?? { min: 1, max: 500 };
    const b = body.trim();
    if (b.length < lim.min) throw new BadRequestException(`답글은 ${lim.min}자 이상이어야 해요.`);
    if (b.length > lim.max) throw new BadRequestException(`답글은 ${lim.max}자까지 쓸 수 있어요.`);
    return b;
  }

  /**
   * 답글 등록 대기로. 네이버 · 배달: 맥미니 *.review-reply, ig · th: queued 로 두고 루틴(또는 바로)이 올린다.
   * 연결이 없으면 던진다.
   */
  async queueReply(item: InboxItem, body: string, auto = false): Promise<InboxItem> {
    if (item.replyStatus === 'posted') throw new BadRequestException('이미 답글이 등록됐어요.');
    if (item.replyStatus === 'queued') throw new BadRequestException('등록 중이에요. 잠시 기다려 주세요.');
    const ch = item.channel as InboxChannel;
    // 심사 계정 매장: 바깥(네이버 · 인스타 · 스레드)에 보내지 않고 바로 등록됨으로
    if (await this.account.isReviewStore(item.storeId))
      return this.prisma.inboxItem.update({
        where: { id: item.id },
        data: { replyStatus: 'posted', replyBody: body, replyError: null, replyAuto: auto, replyAt: new Date() },
      });
    const conn = await this.prisma.connection.findUnique({ where: { storeId_channel: { storeId: item.storeId, channel: ch } } });
    if (!conn || conn.status !== 'connected')
      throw new BadRequestException(`${josa(CHANNELS[ch].label, '을/를')} 먼저 연결해 주세요.`);
    const next = await this.prisma.inboxItem.update({
      where: { id: item.id },
      data: { replyStatus: 'queued', replyBody: body, replyError: null, replyAuto: auto },
    });
    const kind = kindFor(ch, 'review-reply');
    if (kind)
      await this.jobs.enqueue(kind, { itemId: item.id }, {
        connectionId: conn.id,
        storeId: item.storeId,
        priority: 2,
        maxAttempts: 2,
        dedupeKey: `reply:${item.id}`,
      });
    return next;
  }

  async reply(u: AuthUser, itemId: string, body: string) {
    const { item } = await this.access.item(u, itemId);
    const b = this.check(item, body);
    const q = await this.queueReply(item, b);
    // 인스타 · 스레드는 서버가 바로 올린다
    if (q.replyStatus === 'queued' && (q.channel === 'ig' || q.channel === 'th')) return toItem(await this.sns.reply(q, b));
    return toItem(q);
  }

  async redraft(u: AuthUser, itemId: string, hint?: string) {
    const { item, store } = await this.access.item(u, itemId);
    const plan = await this.account.plan(store.ownerId);
    const left = aiRepliesLeft(plan, (await this.account.usage(store.ownerId)).aiReplies);
    if (left === 0) throw new ForbiddenException(`이번 달 AI 답글 ${plan.aiReplies}개를 다 썼어요. 요금제를 올리면 무제한이에요.`);
    const j = await this.ai.enqueue('ai.reply-redo', { itemId: item.id, hint: hint?.trim() || null }, { storeId: store.id, userId: u.id });
    return this.ai.state(j);
  }

  /** 각 항목의 첫 초안으로 한꺼번에 */
  async bulkReply(u: AuthUser, storeId: string, ids: string[]) {
    await this.access.store(u, storeId);
    const L = await this.prisma.inboxItem.findMany({ where: { id: { in: ids }, storeId } });
    let queued = 0;
    for (const it of L) {
      if (!it.drafts.length || !(TODO as readonly string[]).includes(it.replyStatus)) continue;
      try {
        await this.queueReply(it, this.check(it, it.drafts[0]));
        queued++;
      } catch {
        // 연결 없음 · 길이 안 맞음은 건너뛴다
      }
    }
    return { queued };
  }
}
