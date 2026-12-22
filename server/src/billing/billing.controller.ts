import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { IsIn, IsString, MaxLength } from 'class-validator';
import { PLAN_KEYS } from '@lite/shared';
import { CurrentUser, Public } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { env } from '../common/env';
import { AccountService } from '../core/account.service';
import { BillingService } from './billing.service';

class BrandpayAuthDto {
  @IsString() @MaxLength(500) code!: string;
  @IsString() @MaxLength(300) customerKey!: string;
}
class SubscribeDto {
  @IsIn(PLAN_KEYS) plan!: string;
  @IsIn(['monthly', 'yearly']) cycle!: 'monthly' | 'yearly';
}

@Controller()
export class BillingController {
  constructor(
    private readonly svc: BillingService,
    private readonly account: AccountService,
  ) {}

  /** 브랜드페이 클라이언트 키 (공개 키, test_ck_ / live_ck_). 앱은 Vercel 의 TOSS_CLIENT_KEY 가 없으면 여기서 받는다 */
  @Get('billing/brandpay/key')
  @Public()
  key() {
    return { clientKey: env('TOSS_CLIENT_KEY') ?? env('NEXT_PUBLIC_TOSS_CLIENT_KEY') };
  }

  @Get('subscription')
  get(@CurrentUser() u: AuthUser) {
    return this.account.subscriptionView(u.id);
  }

  @Post('billing/brandpay/auth')
  @HttpCode(200)
  auth(@CurrentUser() u: AuthUser, @Body() d: BrandpayAuthDto) {
    return this.svc.authBrandpay(u, d.code, d.customerKey);
  }

  /** 등록 · 결제 관리 창을 닫은 뒤: 브랜드페이에 등록된 결제수단을 다시 읽는다 */
  @Post('billing/brandpay/sync')
  @HttpCode(200)
  sync(@CurrentUser() u: AuthUser) {
    return this.svc.syncBrandpay(u.id);
  }

  @Post('subscription')
  @HttpCode(200)
  subscribe(@CurrentUser() u: AuthUser, @Body() d: SubscribeDto) {
    return this.svc.subscribe(u, d.plan, d.cycle);
  }

  @Post('subscription/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser) {
    return this.svc.cancel(u);
  }

  @Post('subscription/resume')
  @HttpCode(200)
  resume(@CurrentUser() u: AuthUser) {
    return this.svc.resume(u);
  }

  @Get('payments')
  payments(@CurrentUser() u: AuthUser) {
    return this.svc.payments(u.id);
  }

  /** 토스 웹훅 (본문은 다시 조회해 확인하므로 서명 없이 받는다) */
  @Post('billing/webhook/toss')
  @Public()
  @HttpCode(200)
  webhook(@Body() body: Record<string, any>) {
    return this.svc.webhook(body);
  }
}
