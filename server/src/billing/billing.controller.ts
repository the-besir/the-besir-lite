import { Body, Controller, Delete, Get, Header, HttpCode, Post } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PLAN_KEYS } from '@lite/shared';
import { CurrentUser, Public } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { AccountService } from '../core/account.service';
import { BillingService } from './billing.service';

/** 나이스 빌링 결제창 returnUrl 로 온 값 (앱의 /billing/nice/return 이 그대로 넘긴다) */
class NiceReturnDto {
  @IsOptional() @IsString() @MaxLength(10) authResultCode?: string;
  @IsOptional() @IsString() @MaxLength(500) authResultMsg?: string;
  @IsOptional() @IsString() @MaxLength(64) tid?: string;
  @IsOptional() @IsString() @MaxLength(64) clientId?: string;
  @IsOptional() @IsString() @MaxLength(64) orderId?: string;
  @IsOptional() @IsString() @MaxLength(20) amount?: string;
  @IsOptional() @IsString() @MaxLength(500) mallReserved?: string;
  @IsOptional() @IsString() @MaxLength(64) authToken?: string;
  @IsOptional() @IsString() @MaxLength(256) signature?: string;
  @IsOptional() @IsString() @MaxLength(2) isBill?: string;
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

  /** 결제 준비가 됐는지 (나이스 키) */
  @Get('billing/ready')
  @Public()
  ready() {
    return { ready: this.svc.ready };
  }

  @Get('subscription')
  get(@CurrentUser() u: AuthUser) {
    return this.account.subscriptionView(u.id);
  }

  /** 카드 등록 시작: 나이스 빌링 결제창에 넘길 clientId · orderId */
  @Post('billing/card/start')
  @HttpCode(200)
  startCard(@CurrentUser() u: AuthUser) {
    return this.svc.startCard(u);
  }

  /** 결제창 결과로 카드 등록 마치기. 로그인 쿠키가 없어 서명한 주문번호 · 나이스 서명으로 확인한다 */
  @Post('billing/card/finish')
  @Public()
  @HttpCode(200)
  finishCard(@Body() d: NiceReturnDto) {
    return this.svc.finishCard(d);
  }

  @Delete('billing/card')
  removeCard(@CurrentUser() u: AuthUser) {
    return this.svc.removeCard(u);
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

  /** 나이스 웹훅. 서명을 확인하고, 응답은 text/html "OK" 여야 성공으로 본다 */
  @Post('billing/webhook/nice')
  @Public()
  @HttpCode(200)
  @Header('content-type', 'text/html; charset=utf-8')
  async webhook(@Body() body: Record<string, any>) {
    await this.svc.webhook(body).catch(() => undefined);
    return 'OK';
  }
}
