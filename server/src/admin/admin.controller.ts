import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsString, Length, Matches, ValidateIf } from 'class-validator';
import { CurrentUser, OperatorOnly } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { AdminService } from './admin.service';

class WorkerDto {
  @IsString() @Length(2, 40) @Matches(/^[\w.-]+$/) name!: string;
  @IsOptional() @IsIn(['browser', 'ai']) kind?: 'browser' | 'ai';
}
class MoveDto {
  @ValidateIf((_, v) => v !== null) @IsString() workerId!: string | null;
}

@Controller('admin')
@OperatorOnly()
export class AdminController {
  constructor(private readonly svc: AdminService) {}

  @Get('summary')
  summary() {
    return this.svc.summary();
  }

  @Get('owners')
  owners(@Query('q') q?: string, @Query('plan') plan?: string, @Query('status') status?: string) {
    return this.svc.owners(q, plan, status);
  }

  @Get('owners/:id')
  owner(@Param('id') id: string) {
    return this.svc.owner(id);
  }

  /** 시험용: 구독을 '결제 전'으로 (결제 기록 · 등록한 결제수단은 그대로) */
  @Post('owners/:id/reset-subscription')
  @HttpCode(200)
  resetSubscription(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.resetSubscription(u.id, id);
  }

  @Get('workers')
  workers() {
    return this.svc.workers();
  }

  @Post('workers')
  createWorker(@CurrentUser() u: AuthUser, @Body() d: WorkerDto) {
    return this.svc.createWorker(u.id, d.name, d.kind ?? 'browser');
  }

  @Delete('workers/:id')
  revokeWorker(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.revokeWorker(u.id, id);
  }

  @Get('connections')
  connections(@Query('status') status?: string, @Query('channel') channel?: string) {
    return this.svc.connections(status, channel);
  }

  @Post('connections/:id/move')
  @HttpCode(200)
  move(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: MoveDto) {
    return this.svc.moveConnection(u.id, id, d.workerId);
  }

  @Get('jobs')
  jobs(@Query('state') state?: string, @Query('kind') kind?: string) {
    return this.svc.jobs(state, kind);
  }

  @Post('jobs/:id/retry')
  @HttpCode(200)
  retry(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.retryJob(u.id, id);
  }

  @Get('ai-usage')
  aiUsage(@Query('days') days?: string) {
    return this.svc.aiUsage(Number(days ?? 14));
  }

  @Get('payments')
  payments(@Query('status') status?: string) {
    return this.svc.payments(status);
  }
}
