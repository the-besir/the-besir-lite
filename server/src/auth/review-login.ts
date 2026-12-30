import { Body, Controller, ForbiddenException, Headers, HttpCode, Logger, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, timingSafeEqual } from 'node:crypto';
import { IsString, MaxLength } from 'class-validator';
import { env } from '../common/env';
import { AccountService, META_REVIEW_DOMAIN } from '../core/account.service';
import { AuditService } from '../core/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { DEFAULT_TONE } from '../views/views';
import { Public } from './auth.decorators';
import { fillReviewDemo } from './review-demo';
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

/** 앱스토어 · 플레이 심사 메모에 적은 아이디. 서버의 REVIEW_LOGIN_ID 가 달라도 이 아이디로 같은 심사 계정에 들어온다 */
export const APP_REVIEW_ID = 'thebesir-review';

/**
 * Meta 앱 검수 심사자 아이디. 비밀번호는 REVIEW_LOGIN_PASSWORD 와 같다. 결제 없이 구독 중이고 시험 데이터는 넣지 않는다.
 * 심사관이 자기 인스타 · 스레드를 실제로 연결해 댓글 · 답글 · 게시를 확인해야 해서 시험 계정과 나눴다.
 */
export const META_REVIEW_ID = 'meta-review';
export const metaReviewEmail = `${META_REVIEW_ID}${META_REVIEW_DOMAIN}`;

/** 앱(아이폰 · 안드로이드) 안에서 연 화면인지. 앱은 User-Agent 끝에 "TheBesirLite/1.0.0 iOS|Android" 를 붙인다 */
export const inNativeApp = (ua: string | undefined) => /TheBesirLite\/[\d.]+ (iOS|Android)/.test(ua ?? '');

/**
 * 어느 심사 계정으로 들어갈지.
 * - 앱에서 REVIEW_LOGIN_ID: 앱스토어 심사용, 결제 없이 프로 플러스 (앱 안에서는 결제를 안 하므로)
 * - 웹에서 REVIEW_LOGIN_ID: 토스 심사관이 이 아이디를 쓸 수도 있어 따로 둔 결제 전 계정 (<id>-web)
 * - toss-review: 늘 결제 전 계정 (주문 · 결제창까지 가 볼 수 있게)
 */
export function reviewAccount(input: string, reviewId: string, ua: string | undefined): { key: string; paid: boolean } {
  if (input === TOSS_REVIEW_ID) return { key: TOSS_REVIEW_ID, paid: false };
  if (inNativeApp(ua)) return { key: reviewId.toLowerCase(), paid: true };
  return { key: `${reviewId.toLowerCase()}-web`, paid: false };
}

/**
 * 심사용 아이디 · 비밀번호 로그인 (토스페이먼츠 · 앱스토어 심사 담당자용).
 * REVIEW_LOGIN_ID · REVIEW_LOGIN_PASSWORD 가 서버에 있을 때만 켜진다. 이 계정 하나만 들어온다.
 * 처음 로그인하면 가입 정보 · 시험 매장을 채워 둔 사장님 계정을 만든다 (심사용이라 결제 없이 구독 중).
 */
/** 심사 계정 구독: 1년 (결제 기록 · 다음 결제 없음) */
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
  async login(@Body() d: ReviewLoginDto, @Headers('x-client-ua') clientUa?: string, @Headers('user-agent') ua?: string) {
    const id = env('REVIEW_LOGIN_ID');
    const pw = env('REVIEW_LOGIN_PASSWORD');
    if (!id || !pw) throw new ForbiddenException('아이디 로그인이 꺼져 있어요.');
    const raw = d.id.trim().toLowerCase();
    // 심사 메모의 아이디(thebesir-review)는 서버 아이디와 같은 계정으로
    const input = raw === APP_REVIEW_ID ? id.toLowerCase() : raw;
    const toss = input === TOSS_REVIEW_ID;
    const meta = input === META_REVIEW_ID;
    const ok = (toss || meta || sameSecret(input, id.toLowerCase())) && sameSecret(d.password, pw);
    if (!ok) {
      this.logger.warn('심사용 로그인 실패');
      throw new UnauthorizedException('아이디 또는 비밀번호가 맞지 않아요.');
    }
    if (meta) return this.metaReviewer();
    const acct = reviewAccount(input, id, clientUa || ua);
    const email = reviewEmail(acct.key);
    let u = await this.prisma.user.findFirst({ where: { email, deletedAt: null } });
    if (!u) {
      u = await this.prisma.user.create({
        data: {
          role: 'OWNER',
          name: acct.paid ? '심사 담당자' : '토스 심사 담당자',
          email,
          phone: '01000000000',
          gender: 'M',
          ageRange: '30-39',
          // 심사 담당자는 결제 없이 모든 기능을 본다 (결제는 앱 밖 웹에서만)
          subscription: { create: acct.paid ? REVIEW_SUB() : { plan: 'free', status: 'free' } },
          stores: { create: { name: '심사용 매장', industry: 'etc', address: '서울특별시', tone: J(DEFAULT_TONE) } },
        },
      });
    }
    // 이미 있던 심사 계정도 늘 구독 중으로 (결제 전 상태로 남아 기능이 막히지 않게)
    if (acct.paid) await this.prisma.subscription.upsert({ where: { userId: u.id }, create: { userId: u.id, ...REVIEW_SUB() }, update: REVIEW_SUB() });
    // 앱 심사 계정은 빈 매장이면 심사관이 볼 게 없다: 시험 리뷰 · 댓글 · 게시물을 채운다 (토스 심사 계정은 결제 전 상태 그대로)
    if (acct.paid) {
      const store = await this.prisma.store.findFirst({ where: { ownerId: u.id, deletedAt: null }, orderBy: { createdAt: 'asc' } });
      if (store) await fillReviewDemo(this.prisma, store.id).catch((e: Error) => this.logger.warn(`심사 시험 데이터 실패: ${e.message}`));
    }
    return this.signIn(u);
  }

  /** Meta 심사자: 빈 매장 하나와 구독만 만든다. 자동 답글은 꺼서 심사관이 손으로 답글을 달아 볼 수 있게 한다 */
  private async metaReviewer() {
    let u = await this.prisma.user.findFirst({ where: { email: metaReviewEmail, deletedAt: null } });
    if (!u) {
      u = await this.prisma.user.create({
        data: {
          role: 'OWNER',
          name: 'Meta Reviewer',
          email: metaReviewEmail,
          phone: '01000000000',
          gender: 'M',
          ageRange: '30-39',
          stores: { create: { name: 'Meta Review Store', industry: 'etc', address: '서울특별시', tone: J({ ...DEFAULT_TONE, autoReply: { ...DEFAULT_TONE.autoReply, enabled: false }, autoReplies: { ...DEFAULT_TONE.autoReplies, naver: { enabled: false, since: null } } }) } },
        },
      });
    }
    await this.prisma.subscription.upsert({ where: { userId: u.id }, create: { userId: u.id, ...REVIEW_SUB() }, update: REVIEW_SUB() });
    return this.signIn(u);
  }

  private async signIn(u: { id: string; role: JwtPayload['role'] }) {
    await this.audit.log({ actorId: u.id, action: 'auth.review-login', target: 'User', targetId: u.id });
    const p: JwtPayload = { sub: u.id, role: u.role };
    return { token: this.jwt.sign(p), me: await this.account.me(u.id) };
  }
}
