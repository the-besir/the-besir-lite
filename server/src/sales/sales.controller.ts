import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { SalesService } from './sales.service';

/** 매출 (배달앱 사장님 사이트에서 가져온 주문 · 일별 합계) */
@Controller()
export class SalesController {
  constructor(private readonly svc: SalesService) {}

  /** 기간 매출: 날짜 × 채널, 채널별 합계, 채널마다 3년 채우기 진행 */
  @Get('stores/:id/sales')
  range(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.range(u, id, from, to);
  }

  /** [지금 가져오기]: 어제 ~ 오늘 매출을 바로 읽게 (매장마다 5분에 한 번) */
  @Post('stores/:id/sales/refresh')
  refresh(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.refresh(u, id);
  }

  /** 대시보드 매출 · 인사이트 */
  @Get('stores/:id/sales/insights')
  insights(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.insights(u, id);
  }

  /** 주문 목록 (?date=YYYY-MM-DD&channel=bm&cursor=) */
  @Get('stores/:id/sales/orders')
  orders(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Query('date') date?: string,
    @Query('channel') channel?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.svc.orders(u, id, { date, channel, cursor });
  }
}
