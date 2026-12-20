import { createParamDecorator, type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Worker } from '@prisma/client';
import type { Request } from 'express';
import { sha256 } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';

/** 맥미니 작업장 접속 키: Authorization: Bearer <키>. 키는 Worker 마다 (admin 에서 발급 · 회수) */
@Injectable()
export class WorkerGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request & { worker?: Worker }>();
    const key = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    if (key.length < 24) throw new UnauthorizedException('작업장 키가 맞지 않아요.');
    const w = await this.prisma.worker.findUnique({ where: { keyHash: sha256(key) } });
    if (!w || w.revokedAt) throw new UnauthorizedException('작업장 키가 맞지 않아요.');
    req.worker = w;
    return true;
  }
}

export const CurrentWorker = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Worker => ctx.switchToHttp().getRequest<{ worker: Worker }>().worker,
);
