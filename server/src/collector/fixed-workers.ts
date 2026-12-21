import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 고정 작업장: 콘솔에서 키를 발급하지 않아도 서버가 켜질 때 스스로 등록한다.
 * 키 원문은 그 맥의 the-besir-collector brands.json 에만 있고, 여기에는 지문(sha256)만 둔다(지문으로 키를 알아낼 수 없다).
 * 이미 있으면 건드리지 않는다: 콘솔에서 회수(revokedAt)한 키를 다시 살리지 않는다.
 */
export const FIXED_WORKERS = [
  // 2026-12-21: 대표 맥(라이트 브라우저 수집기)
  { name: 'mac-lite-01', kind: 'browser', keyHash: '78df8045fcd2188d63ef43a2aec3141dff60348872a7dcfd10fb53c01289f464', keyPrefix: 'lt_4198a' },
  // 같은 맥의 AI 작업자(구독 Claude). 수집기와 키가 따로다
  { name: 'mac-lite-01-ai', kind: 'ai', keyHash: 'adf4741a952f298b36add29a96f1f3288fa2e7c46e11c48ce3124ae9335f9a79', keyPrefix: 'lt_5b7c4' },
] as const;

@Injectable()
export class FixedWorkers implements OnApplicationBootstrap {
  private readonly logger = new Logger(FixedWorkers.name);
  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    for (const w of FIXED_WORKERS) {
      try {
        const have = await this.prisma.worker.findFirst({ where: { OR: [{ keyHash: w.keyHash }, { name: w.name }] } });
        if (have) continue;
        await this.prisma.worker.create({ data: { ...w } });
        this.logger.log(`고정 작업장 등록: ${w.name}`);
      } catch (e) {
        this.logger.warn(`고정 작업장 등록 실패 ${w.name}: ${(e as Error).message}`);
      }
    }
  }
}
