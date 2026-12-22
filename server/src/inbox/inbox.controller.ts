import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { InboxQuery } from '@lite/shared';
import { AiQueue } from '../ai/ai-queue.service';
import { CurrentUser, Paid } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { StoreAccess } from '../auth/store-access';
import { PrismaService } from '../prisma/prisma.service';
import { LiteRoutines } from '../routines/lite-routines';
import { InboxService } from './inbox.service';

class ReplyDto {
  @IsString() @MaxLength(1000) body!: string;
}
class RedraftDto {
  @IsOptional() @IsString() @MaxLength(200) hint?: string;
}
class CollectDto {
  @IsIn(['review', 'comment']) kind!: 'review' | 'comment';
}
class BulkDto {
  @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) ids!: string[];
}

/** 결제한 사장님만 (auth.decorators.ts) */
@Paid()
@Controller()
export class InboxController {
  constructor(
    private readonly svc: InboxService,
    private readonly ai: AiQueue,
    private readonly prisma: PrismaService,
    private readonly access: StoreAccess,
    private readonly routines: LiteRoutines,
  ) {}

  /** 지금 가져오기 (리뷰 · 댓글) */
  @Post('stores/:id/inbox/collect')
  @HttpCode(200)
  async collect(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: CollectDto) {
    await this.access.store(u, id);
    return this.routines.collectNow(id, d.kind);
  }

  @Get('stores/:id/inbox')
  list(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query() q: InboxQuery) {
    return this.svc.list(u, id, q);
  }

  @Post('inbox/:itemId/reply')
  @HttpCode(200)
  reply(@CurrentUser() u: AuthUser, @Param('itemId') id: string, @Body() d: ReplyDto) {
    return this.svc.reply(u, id, d.body);
  }

  @Post('inbox/:itemId/redraft')
  @HttpCode(200)
  redraft(@CurrentUser() u: AuthUser, @Param('itemId') id: string, @Body() d: RedraftDto) {
    return this.svc.redraft(u, id, d.hint);
  }

  @Post('stores/:id/inbox/bulk-reply')
  @HttpCode(200)
  bulk(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: BulkDto) {
    return this.svc.bulkReply(u, id, d.ids);
  }

  /** 사람이 기다리는 AI 일 (화면은 2초마다, 55초까지) */
  @Get('ai/jobs/:jobId')
  async job(@CurrentUser() u: AuthUser, @Param('jobId') id: string) {
    const j = await this.prisma.job.findUnique({ where: { id } });
    if (!j || j.queue !== 'ai') throw new NotFoundException('AI 작업을 찾을 수 없어요.');
    if (j.userId !== u.id) {
      if (!j.storeId) throw new NotFoundException('AI 작업을 찾을 수 없어요.');
      await this.access.store(u, j.storeId);
    }
    return this.ai.state(j);
  }
}
