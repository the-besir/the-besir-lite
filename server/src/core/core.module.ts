import { Global, Module } from '@nestjs/common';
import { AiPlanner } from '../ai/ai-planner.service';
import { AiQueue } from '../ai/ai-queue.service';
import { ClaudeClient } from '../ai/claude.client';
import { StoreAccess } from '../auth/store-access';
import { MediaCompressor } from '../files/media-compress';
import { StorageService } from '../files/storage.service';
import { JobsService } from '../jobs/jobs.service';
import { MetaClient } from '../meta/meta.client';
import { SnsService } from '../meta/sns.service';
import { NotificationsService, PUSH_PROVIDER } from '../notifications/notifications.service';
import { DevicePushProvider } from '../notifications/push';
import { AccountService } from './account.service';
import { AuditService } from './audit.service';
import { ConnectionOps } from './connection-ops.service';
import { MetaPurge } from './meta-purge.service';

/** 여러 기능이 같이 쓰는 서비스 (대기열 · AI · 알림 · 저장소 · Meta) */
const SHARED = [
  AuditService,
  AccountService,
  ConnectionOps,
  MetaPurge,
  JobsService,
  NotificationsService,
  StorageService,
  MediaCompressor,
  StoreAccess,
  AiQueue,
  AiPlanner,
  ClaudeClient,
  MetaClient,
  SnsService,
];

@Global()
@Module({
  providers: [...SHARED, { provide: PUSH_PROVIDER, useClass: DevicePushProvider }],
  exports: SHARED,
})
export class CoreModule {}
