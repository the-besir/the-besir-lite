import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';

/** 감사로그. 비번 · 토큰은 넣지 않는다 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  constructor(private readonly prisma: PrismaService) {}

  async log(d: { actorId?: string | null; action: string; target?: string; targetId?: string; diff?: unknown }) {
    await this.prisma.auditLog
      .create({
        data: {
          actorId: d.actorId ?? null,
          action: d.action,
          target: d.target ?? null,
          targetId: d.targetId ?? null,
          diff: d.diff === undefined ? undefined : J(d.diff),
        },
      })
      .catch((e: Error) => this.logger.warn(`감사로그 실패: ${e.message}`));
  }
}
