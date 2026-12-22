import { CanActivate, ExecutionContext, ForbiddenException, HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { effectivePlan } from '../billing/limits';
import { PrismaService } from '../prisma/prisma.service';
import { RULE_KEY, type Rule } from './auth.decorators';
import type { AuthUser, JwtPayload } from './auth.types';

/** 전역 가드. 규칙은 auth.decorators.ts */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const rule = this.reflector.getAllAndOverride<Rule | undefined>(RULE_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (rule?.type === 'public') return true;
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) throw new UnauthorizedException('로그인이 필요해요.');
    let p: JwtPayload;
    try {
      p = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
    const u = await this.prisma.user.findUnique({
      where: { id: p.sub },
      select: { id: true, role: true, name: true, deletedAt: true, lastActiveAt: true },
    });
    if (!u || u.deletedAt) throw new UnauthorizedException('사용할 수 없는 계정이에요.');
    req.user = { id: u.id, role: u.role, name: u.name };
    // 마지막 활동 (10분에 한 번만 쓴다)
    if (!u.lastActiveAt || Date.now() - u.lastActiveAt.getTime() > 600_000)
      void this.prisma.user.update({ where: { id: u.id }, data: { lastActiveAt: new Date() } }).catch(() => undefined);
    if (rule?.type === 'operator' && u.role !== 'OPERATOR') throw new ForbiddenException('운영자만 쓸 수 있어요.');
    if (rule?.type === 'paid' && u.role !== 'OPERATOR') {
      const s = await this.prisma.subscription.findUnique({ where: { userId: u.id } });
      if (effectivePlan(s).key === 'free')
        throw new HttpException({ statusCode: 402, code: 'payment_required', message: '요금제를 결제하면 쓸 수 있어요.' }, HttpStatus.PAYMENT_REQUIRED);
    }
    return true;
  }
}
