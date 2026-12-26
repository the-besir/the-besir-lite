import { Module } from '@nestjs/common';
import { AdminController } from './admin/admin.controller';
import { AdminService } from './admin/admin.service';
import { AiHandlers } from './ai/ai-handlers';
import { AiRunner } from './ai/ai-runner';
import { BillingController } from './billing/billing.controller';
import { BillingService } from './billing/billing.service';
import { NiceClient } from './billing/nice.client';
import { CollectorController } from './collector/collector.controller';
import { CollectorService } from './collector/collector.service';
import { FixedWorkers } from './collector/fixed-workers';
import { WorkerGuard } from './collector/worker.guard';
import { ConsentsController } from './consents/consents.controller';
import { ConnectionsController } from './connections/connections.controller';
import { ConnectionsService } from './connections/connections.service';
import { FilesController } from './files/files.controller';
import { HealthController } from './health/health.controller';
import { InboxController } from './inbox/inbox.controller';
import { InboxService } from './inbox/inbox.service';
import { NotificationsController } from './notifications/notifications.controller';
import { PostsController } from './posts/posts.controller';
import { AdminPosController, PosController } from './pos/pos.controller';
import { PosService } from './pos/pos.service';
import { PostsService } from './posts/posts.service';
import { VideoRenderer } from './posts/video-render';
import { LiteRoutines } from './routines/lite-routines';
import { RoutinesService } from './routines/routines.service';
import { SalesController } from './sales/sales.controller';
import { SalesService } from './sales/sales.service';
import { HomeService } from './stores/home.service';
import { NaverPlacesService } from './stores/naver-places';
import { StoresController } from './stores/stores.controller';
import { StoresService } from './stores/stores.service';
import { AdminTemplatesController, TemplatesController } from './templates/templates.controller';
import { TemplatesService } from './templates/templates.service';

/** 화면 · 맥미니 · 운영자 API 와 루틴 */
@Module({
  controllers: [
    HealthController,
    StoresController,
    InboxController,
    PostsController,
    FilesController,
    ConnectionsController,
    BillingController,
    NotificationsController,
    ConsentsController,
    CollectorController,
    AdminController,
    TemplatesController,
    AdminTemplatesController,
    SalesController,
    PosController,
    AdminPosController,
  ],
  providers: [
    StoresService,
    PosService,
    HomeService,
    NaverPlacesService,
    InboxService,
    PostsService,
    VideoRenderer,
    ConnectionsService,
    BillingService,
    NiceClient,
    CollectorService,
    FixedWorkers,
    WorkerGuard,
    AdminService,
    AiHandlers,
    AiRunner,
    RoutinesService,
    LiteRoutines,
    TemplatesService,
    SalesService,
  ],
})
export class FeaturesModule {}
