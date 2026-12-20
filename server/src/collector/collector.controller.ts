import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import type { Worker } from '@prisma/client';
import { AiQueue } from '../ai/ai-queue.service';
import { Public } from '../auth/auth.decorators';
import { StorageService } from '../files/storage.service';
import {
  AiDoneDto,
  AiFailDto,
  AiFileDto,
  AiLeaseDto,
  ChallengeDto,
  DoneDto,
  FailDto,
  HeartbeatDto,
  LeaseDto,
  SessionDto,
} from './collector.dto';
import { CollectorService } from './collector.service';
import { CurrentWorker, WorkerGuard } from './worker.guard';

/** 맥미니 작업장 전용 (로그인 대신 Worker 접속 키). 규격: docs/API.md 마지막 장 */
@Controller('collector')
@Public()
@UseGuards(WorkerGuard)
export class CollectorController {
  constructor(
    private readonly svc: CollectorService,
    private readonly ai: AiQueue,
    private readonly storage: StorageService,
  ) {}

  @Post('heartbeat')
  @HttpCode(200)
  heartbeat(@CurrentWorker() w: Worker, @Body() d: HeartbeatDto) {
    return this.svc.heartbeat(w, d);
  }

  @Post('lease')
  @HttpCode(200)
  lease(@CurrentWorker() w: Worker, @Body() d: LeaseDto) {
    return this.svc.lease(w, d.kinds, d.max ?? 4);
  }

  @Post('jobs/:id/done')
  @HttpCode(200)
  done(@CurrentWorker() w: Worker, @Param('id') id: string, @Body() d: DoneDto) {
    return this.svc.done(w, id, d.result ?? {});
  }

  @Post('jobs/:id/fail')
  @HttpCode(200)
  fail(@CurrentWorker() w: Worker, @Param('id') id: string, @Body() d: FailDto) {
    return this.svc.fail(w, id, d);
  }

  @Post('jobs/:id/session')
  @HttpCode(200)
  session(@CurrentWorker() w: Worker, @Param('id') id: string, @Body() d: SessionDto) {
    return this.svc.session(w, id, d.connectionId, d.state);
  }

  @Post('jobs/:id/challenge')
  @HttpCode(200)
  postChallenge(@CurrentWorker() w: Worker, @Param('id') id: string, @Body() d: ChallengeDto) {
    return this.svc.postChallenge(w, id, d);
  }

  @Get('jobs/:id/challenge')
  getChallenge(@CurrentWorker() w: Worker, @Param('id') id: string) {
    return this.svc.getChallenge(w, id);
  }

  // ───────── AI 작업 (구독 Claude Code)

  @Post('ai/lease')
  @HttpCode(200)
  async aiLease(@CurrentWorker() w: Worker, @Body() d: AiLeaseDto) {
    void this.svc.heartbeat(w, { kind: 'ai' }).catch(() => undefined);
    const L = await this.ai.lease(w.id, d.max ?? 1);
    return L.map((t) => ({
      id: t.id,
      kind: t.kind,
      attempts: t.attempts,
      system: t.system,
      prompt: t.prompt,
      schema: t.schema,
      effort: t.effort ?? 'medium',
      // v1 작업자 호환: 도구 · 웹 검색은 쓰지 않는다
      tools: [],
      webSearch: false,
      files: (t.files ?? []).map((f) => ({ name: f.name, mime: f.mime })),
    }));
  }

  /** 첨부(게시글 사진) 내용 */
  @Post('ai/jobs/:id/file')
  @HttpCode(200)
  async aiFile(@CurrentWorker() w: Worker, @Param('id') id: string, @Body() d: AiFileDto) {
    const f = await this.ai.file(w.id, id, d.i);
    const buf = await this.storage.read(f.url);
    return { name: f.name, mime: f.mime, data: buf.toString('base64') };
  }

  @Post('ai/jobs/:id/done')
  @HttpCode(200)
  aiDone(@CurrentWorker() w: Worker, @Param('id') id: string, @Body() d: AiDoneDto) {
    return this.ai.done(w.id, id, { text: d.text, model: d.model, usage: d.usage });
  }

  @Post('ai/jobs/:id/fail')
  @HttpCode(200)
  aiFail(@CurrentWorker() w: Worker, @Param('id') id: string, @Body() d: AiFailDto) {
    return this.ai.fail(w.id, id, d.error, d.retry ?? false);
  }
}
