import { Body, Controller, ForbiddenException, HttpCode, Logger, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, timingSafeEqual } from 'node:crypto';
import { IsString, MaxLength } from 'class-validator';
import { env } from '../common/env';
import { AccountService } from '../core/account.service';
import { AuditService } from '../core/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { DEFAULT_TONE } from '../views/views';
import { Public } from './auth.decorators';
import type { JwtPayload } from './auth.types';

class ReviewLoginDto {
  @IsString() @MaxLength(100) id!: string;
  @IsString() @MaxLength(200) password!: string;
}

/** 같은 길이로 바꿔 비교 (길이로 새지 않게) */
export function sameSecret(a: string, b: string) {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
}

/** 심사용 계정 이메일 (소셜 로그인 사장님과 안 겹치게) */
export const reviewEmail = (id: string) => `${id.toLowerCase()}@review.the-besir.com`;

/** 토스페이먼츠 심사용 아이디. 비밀번호는 REVIEW_LOGIN_PASSWORD 와 같고, 결제 전 상태로 둬서 주문 · 결제창까지 가 볼 수 있게 한다 */
export const TOSS_REVIEW_ID = 'toss-review';

/**
 * 심사용 아이디 · 비밀번호 로그인 (토스페이먼츠 · 앱스토어 심사 담당자용).
 * REVIEW_LOGIN_ID · REVIEW_LOGIN_PASSWORD 가 서버에 있을 때만 켜진다. 이 계정 하나만 들어온다.
 * 처음 로그인하면 가입 정보 · 시험 매장을 채워 둔 사장님 계정을 만든다 (심사용이라 결제 없이 프로 플러스).
 */
/** 심사 계정 구독: 프로 플러스, 1년 (결제 기록 · 다음 결제 없음) */
const REVIEW_SUB = () => {
  const now = new Date();
  return { plan: 'plus', status: 'active' as const, cycle: 'yearly', currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 365 * 86_400_000), nextChargeAt: null, cancelAtPeriodEnd: false };
};

@Controller()
export class ReviewLoginController {
  private readonly logger = new Logger('ReviewLogin');
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly account: AccountService,
    private readonly audit: AuditService,
  ) {}

  @Post('auth/password-login')
  @Public()
  @HttpCode(200)
  async login(@Body() d: ReviewLoginDto) {
    const id = env('REVIEW_LOGIN_ID');
    const pw = env('REVIEW_LOGIN_PASSWORD');
    if (!id || !pw) throw new ForbiddenException('아이디 로그인이 꺼져 있어요.');
    const input = d.id.trim().toLowerCase();
    const toss = input === TOSS_REVIEW_ID;
    const ok = (toss || sameSecret(input, id.toLowerCase())) && sameSecret(d.password, pw);
    if (!ok) {
      this.logger.warn('심사용 로그인 실패');
      throw new UnauthorizedException('아이디 또는 비밀번호가 맞지 않아요.');
    }
    const email = reviewEmail(toss ? TOSS_REVIEW_ID : id);
    let u = await this.prisma.user.findFirst({ where: { email, deletedAt: null } });
    if (!u) {
      u = await this.prisma.user.create({
        data: {
          role: 'OWNER',
          name: toss ? '토스 심사 담당자' : '심사 담당자',
          email,
          phone: '01000000000',
          gender: 'M',
          ageRange: '30-39',
          // 심사 담당자는 결제 없이 모든 기능을 본다 (결제는 앱 밖 웹에서만)
          subscription: { create: toss ? { plan: 'free', status: 'free' } : REVIEW_SUB() },
          stores: { create: { name: '심사용 매장', industry: 'etc', address: '서울특별시', tone: J(DEFAULT_TONE) } },
        },
      });
    }
    // 이미 있던 심사 계정도 늘 프로 플러스로 (결제 전 상태로 남아 기능이 막히지 않게)
    if (!toss) await this.prisma.subscription.upsert({ where: { userId: u.id }, create: { userId: u.id, ...REVIEW_SUB() }, update: REVIEW_SUB() });
    await this.audit.log({ actorId: u.id, action: 'auth.review-login', target: 'User', targetId: u.id });
    const p: JwtPayload = { sub: u.id, role: u.role };
    return { token: this.jwt.sign(p), me: await this.account.me(u.id) };
  }
}
