import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/auth.decorators';
import { aiViaLocal } from '../ai/ai-queue.service';
import { litePhase } from '../common/env';

@Controller('health')
export class HealthController {
  @Get()
  @Public()
  health() {
    return { ok: true, phase: litePhase(), ai: aiViaLocal() ? 'local' : 'api' };
  }
}
