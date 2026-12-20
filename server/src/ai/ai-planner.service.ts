import { Injectable } from '@nestjs/common';
import { aiRepliesLeft, takeWithin } from '../billing/limits';
import { AccountService } from '../core/account.service';
import { PrismaService } from '../prisma/prisma.service';
import { AiQueue } from './ai-queue.service';
import { LABEL_BATCH } from './prompts/label';
import { DRAFT_BATCH } from './prompts/reply';

/** 한 번에 미리 만드는 초안 최대 수 (처음 연결해 옛 리뷰가 몰려도 AI 가 막히지 않게) */
const DRAFT_MAX_PER_RUN = 100;
const DRAFT_WINDOW_DAYS = 30;

const chunk = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** 수집 직후: 분류(ai.review-label) · 초안(ai.reply-draft) 묶음을 매장별로 쌓는다 (9.1) */
@Injectable()
export class AiPlanner {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiQueue,
    private readonly account: AccountService,
  ) {}

  async afterCollect(storeId: string) {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store || store.deletedAt) return { labels: 0, drafts: 0 };

    // 분류: 아직 안 한 것 (50건씩)
    const toLabel = await this.prisma.inboxItem.findMany({
      where: { storeId, labeledAt: null },
      orderBy: { writtenAt: 'desc' },
      take: 200,
      select: { id: true },
    });
    const pendingLabel = await this.prisma.job.findMany({
      where: { kind: 'ai.review-label', storeId, state: { in: ['queued', 'leased'] } },
      select: { params: true },
    });
    const inFlight = new Set(pendingLabel.flatMap((j) => ((j.params as { itemIds?: string[] }).itemIds ?? [])));
    const labelIds = toLabel.map((x) => x.id).filter((id) => !inFlight.has(id));
    for (const ids of chunk(labelIds, LABEL_BATCH))
      await this.ai.enqueue('ai.review-label', { storeId, itemIds: ids }, { storeId });

    // 초안: 답 안 했고 초안 없는 최근 것, 요금제 한도 안에서 (10건씩)
    const plan = await this.account.plan(store.ownerId);
    const used = (await this.account.usage(store.ownerId)).aiReplies;
    const drafting = await this.prisma.inboxItem.count({
      where: { store: { ownerId: store.ownerId }, replyStatus: 'drafting' },
    });
    const left = aiRepliesLeft(plan, used);
    const room = takeWithin(left == null ? null : Math.max(0, left - drafting), DRAFT_MAX_PER_RUN);
    if (room <= 0) return { labels: labelIds.length, drafts: 0 };
    const need = await this.prisma.inboxItem.findMany({
      where: {
        storeId,
        replyStatus: 'none',
        drafts: { isEmpty: true },
        writtenAt: { gte: new Date(Date.now() - DRAFT_WINDOW_DAYS * 86_400_000) },
      },
      orderBy: { writtenAt: 'desc' },
      take: room,
      select: { id: true },
    });
    for (const ids of chunk(
      need.map((x) => x.id),
      DRAFT_BATCH,
    )) {
      await this.prisma.inboxItem.updateMany({
        where: { id: { in: ids }, replyStatus: 'none' },
        data: { replyStatus: 'drafting' },
      });
      await this.ai.enqueue('ai.reply-draft', { storeId, itemIds: ids }, { storeId });
    }
    return { labels: labelIds.length, drafts: need.length };
  }
}
