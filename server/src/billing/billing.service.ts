import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PLANS, type PlanKey } from '@lite/shared';
import type { Subscription } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { decryptField, encryptField } from '../common/crypto';
import { addMonths } from '../common/kst';
import { AccountService } from '../core/account.service';
import { AuditService } from '../core/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { chargeAmount, isPlanKey, nextRetryAt, PLAN_RANK, prorate } from './limits';
import { last4Of, NiceClient, NiceUnknownError, type NiceIssue, type NiceReturn } from './nice.client';

type Cycle = 'monthly' | 'yearly';
const periodEnd = (from: Date, c: Cycle) => addMonths(from, c === 'yearly' ? 12 : 1);
const orderId = () => `lite_${Date.now()}_${randomBytes(6).toString('hex')}`;

/** 구독 · 결제 (docs/PLAN.md 10장) */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly nice: NiceClient,
    private readonly account: AccountService,
    private readonly audit: AuditService,
    private readonly notes: NotificationsService,
  ) {}

  /** 결제 준비가 됐는지 (나이스 키가 있거나 개발용 가짜 결제) */
  get ready() {
    return this.nice.enabled || this.nice.fake;
  }

  /**
   * 카드 등록 시작: 나이스 빌링 결제창에 넘길 값. 주문번호에 회원을 묶어 서명한다
   * (returnUrl 은 나이스가 다른 사이트에서 POST 로 보내 로그인 쿠키가 안 온다).
   */
  startCard(u: AuthUser) {
    if (!this.ready) throw new BadRequestException('결제 준비 중이에요. 잠시 후 다시 시도해 주세요.');
    return {
      clientId: this.nice.clientId ?? 'dev',
      orderId: this.nice.billOrderId(u.id),
      goodsName: '더비서 라이트 정기결제 카드 등록',
      fake: this.nice.fake,
    };
  }

  /**
   * 결제창 returnUrl 결과로 카드 등록 마치기 (빌키확정 → bid 보관).
   * 로그인 대신 서명한 주문번호 · 나이스 서명으로 누구의 카드인지 확인한다. 인증 뒤 10분 안에 불러야 한다.
   */
  async finishCard(p: NiceReturn): Promise<{ ok: true; card: { brand: string } } | { ok: false; message: string }> {
    const fail = (message: string) => ({ ok: false as const, message });
    if (p.authResultCode !== '0000') return fail(p.authResultMsg || '카드 등록을 마치지 못했어요.');
    const userId = this.nice.userOfBillOrder(p.orderId ?? '');
    if (!userId) return fail('카드 등록 시간이 지났어요. 다시 시도해 주세요.');
    if (String(p.amount ?? '0') !== '0' || (p.isBill && p.isBill !== 'Y')) return fail('잘못된 카드 등록 요청이에요.');
    if (!this.nice.verifyReturn(p)) return fail('카드 등록 정보를 확인하지 못했어요. 다시 시도해 주세요.');
    const r = await this.nice.issue(p.tid ?? '').catch((e: Error) => ({ resultCode: 'ERR', resultMsg: e.message }) as NiceIssue);
    if (r.resultCode !== '0000' || !r.bid) {
      this.logger.warn(`빌키확정 실패 ${r.resultCode} ${r.resultMsg}`);
      return fail(`카드를 등록하지 못했어요. ${r.resultMsg ?? ''}`.trim());
    }
    await this.saveMethod(userId, r.bid, r.cardName || '카드');
    return { ok: true, card: { brand: r.cardName || '카드' } };
  }

  /** 새 빌키 보관. 전에 쓰던 빌키는 나이스에서 지운다. 결제 실패 상태였으면 새 카드로 바로 다시 결제 */
  private async saveMethod(userId: string, bid: string, brand: string) {
    const prev = await this.prisma.billingMethod.findUnique({ where: { userId } });
    const data = { provider: 'nicepay', customerKey: userId, methodKeyEnc: encryptField(bid), accessTokenEnc: null, brand, last4: '****' };
    await this.prisma.billingMethod.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    await this.expireOld(prev);
    await this.audit.log({ actorId: userId, action: 'billing.method', target: 'User', targetId: userId, diff: { provider: 'nicepay', brand } });
    const s = await this.account.sub(userId);
    if (s.status === 'past_due') await this.renewOne(s);
  }

  private async expireOld(prev: { provider: string; methodKeyEnc: string | null } | null) {
    const old = prev?.provider === 'nicepay' ? decryptField(prev.methodKeyEnc) : null;
    if (old)
      await this.nice.expire(old, orderId()).catch((e: Error) => this.logger.warn(`옛 빌키 삭제 실패: ${e.message}`));
  }

  /** 카드 지우기. 구독이 이어지는 중이면 막는다 (다음 결제가 실패하므로 해지 먼저) */
  async removeCard(u: AuthUser) {
    const s = await this.account.sub(u.id);
    if ((s.status === 'active' || s.status === 'past_due') && !s.cancelAtPeriodEnd)
      throw new BadRequestException('구독 중에는 카드를 지울 수 없어요. 카드를 바꾸거나 먼저 해지해 주세요.');
    const prev = await this.prisma.billingMethod.findUnique({ where: { userId: u.id } });
    if (prev) {
      await this.prisma.billingMethod.delete({ where: { userId: u.id } });
      await this.expireOld(prev);
      await this.audit.log({ actorId: u.id, action: 'billing.method.remove', target: 'User', targetId: u.id });
    }
    return this.account.subscriptionView(u.id);
  }

  /** 결제 한 번. 성공하면 Payment(paid), 실패하면 Payment(failed) 를 남기고 false */
  private async pay(userId: string, plan: PlanKey, cycle: Cycle, amount: number, name: string) {
    const bm = await this.prisma.billingMethod.findUnique({ where: { userId } });
    const bid = bm?.provider === 'nicepay' ? decryptField(bm.methodKeyEnc) : null;
    if (!bm || !bid) return { ok: false as const, reason: '등록된 카드가 없어요. 카드를 다시 등록해 주세요.' };
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
    const oid = orderId();
    try {
      const r = await this.nice.charge({ bid, orderId: oid, amount, goodsName: name, buyerName: user?.name, buyerEmail: user?.email });
      const ok = r.resultCode === '0000' && r.status === 'paid' && r.amount === amount;
      await this.prisma.payment.create({
        data: {
          userId,
          orderId: oid,
          paymentKey: r.tid || null,
          amount,
          plan,
          cycle,
          status: ok ? 'paid' : 'failed',
          reason: ok ? null : `${r.resultMsg ?? r.status} (${r.resultCode})`.slice(0, 300),
          receiptUrl: r.receiptUrl ?? null,
        },
      });
      const l4 = last4Of(r.card?.cardNum);
      if (ok && l4 && l4 !== bm.last4)
        await this.prisma.billingMethod.update({ where: { userId }, data: { last4: l4, ...(r.card?.cardName ? { brand: r.card.cardName } : {}) } });
      return ok ? { ok: true as const } : { ok: false as const, reason: r.resultMsg || '결제가 승인되지 않았어요.' };
    } catch (e) {
      // 승인됐는지 모르면(연결 끊김 · 시간 초과) 망취소로 되돌리고 실패로 남긴다 → 다음 재시도 때 다시
      if (e instanceof NiceUnknownError)
        await this.nice.netCancel(oid).catch((x: Error) => this.logger.error(`망취소 실패 ${oid}: ${x.message}`));
      const reason = (e as Error).message.slice(0, 300);
      await this.prisma.payment.create({ data: { userId, orderId: oid, amount, plan, cycle, status: 'failed', reason } });
      return { ok: false as const, reason: '결제사 연결이 원활하지 않아요. 잠시 후 다시 시도해 주세요.' };
    }
  }

  /**
   * 요금제 고르기. 처음(체험 · 무료)이면 바로 결제하고 시작, 올리기는 바로 + 남은 기간 일할,
   * 내리기 · 주기 바꾸기는 다음 결제일부터. free 는 해지와 같다.
   */
  async subscribe(u: AuthUser, plan: string, cycle: Cycle) {
    if (!isPlanKey(plan)) throw new BadRequestException('요금제를 골라 주세요.');
    if (plan === 'free') return this.cancel(u);
    const s = await this.account.sub(u.id);
    const stores = (await this.account.usage(u.id)).stores;
    const P = PLANS[plan];
    const now = new Date();
    const paying = s.status === 'active' || s.status === 'past_due';
    if (!paying) {
      const amount = chargeAmount(P, cycle, stores);
      const r = await this.pay(u.id, plan, cycle, amount, `${P.name} (${cycle === 'yearly' ? '연간' : '월간'})`);
      if (!r.ok) throw new BadRequestException(`결제하지 못했어요. ${r.reason}`);
      const end = periodEnd(now, cycle);
      await this.prisma.subscription.update({
        where: { id: s.id },
        data: {
          plan,
          cycle,
          status: 'active',
          trialEndsAt: null,
          currentPeriodStart: now,
          currentPeriodEnd: end,
          nextChargeAt: end,
          cancelAtPeriodEnd: false,
          pendingPlan: null,
          pendingCycle: null,
          failures: 0,
        },
      });
    } else if (PLAN_RANK[plan] > PLAN_RANK[s.plan as PlanKey] && cycle === s.cycle) {
      const from = chargeAmount(PLANS[s.plan as PlanKey], cycle, stores);
      const to = chargeAmount(P, cycle, stores);
      const diff = prorate(from, to, s.currentPeriodStart ?? now, s.currentPeriodEnd ?? periodEnd(now, cycle), now);
      if (diff > 0) {
        const r = await this.pay(u.id, plan, cycle, diff, `${P.name} 올리기 (남은 기간)`);
        if (!r.ok) throw new BadRequestException(`결제하지 못했어요. ${r.reason}`);
      }
      await this.prisma.subscription.update({
        where: { id: s.id },
        data: { plan, pendingPlan: null, pendingCycle: null, cancelAtPeriodEnd: false },
      });
    } else {
      await this.prisma.subscription.update({
        where: { id: s.id },
        data: { pendingPlan: plan === s.plan ? null : plan, pendingCycle: cycle === s.cycle ? null : cycle, cancelAtPeriodEnd: false },
      });
    }
    await this.audit.log({ actorId: u.id, action: 'subscription.change', target: 'Subscription', targetId: s.id, diff: { from: s.plan, to: plan, cycle } });
    return this.account.subscriptionView(u.id);
  }

  /** 해지: 다음 결제일까지 쓰고 결제 전 상태(free)로. 체험 중이면 바로 */
  async cancel(u: AuthUser) {
    const s = await this.account.sub(u.id);
    if (s.status === 'trialing')
      await this.prisma.subscription.update({ where: { id: s.id }, data: { plan: 'free', status: 'free', trialEndsAt: null, canceledAt: new Date() } });
    else if (s.status === 'active' || s.status === 'past_due')
      await this.prisma.subscription.update({ where: { id: s.id }, data: { cancelAtPeriodEnd: true, canceledAt: new Date() } });
    await this.audit.log({ actorId: u.id, action: 'subscription.cancel', target: 'Subscription', targetId: s.id });
    return this.account.subscriptionView(u.id);
  }

  async resume(u: AuthUser) {
    const s = await this.account.sub(u.id);
    if (s.cancelAtPeriodEnd)
      await this.prisma.subscription.update({ where: { id: s.id }, data: { cancelAtPeriodEnd: false, canceledAt: null } });
    await this.audit.log({ actorId: u.id, action: 'subscription.resume', target: 'Subscription', targetId: s.id });
    return this.account.subscriptionView(u.id);
  }

  async payments(userId: string) {
    const L = await this.prisma.payment.findMany({ where: { userId }, orderBy: { paidAt: 'desc' }, take: 100 });
    return L.map(paymentView);
  }

  /**
   * 나이스 웹훅 (결제 · 취소 때). 서명 hex(sha256(tid + amount + ediDate + SecretKey)) 을 확인하고,
   * 우리 주문번호(Payment.orderId)가 있는 것만 상태를 맞춘다. 응답은 text/html "OK" (컨트롤러)
   */
  async webhook(b: { resultCode?: string; tid?: string; orderId?: string; amount?: number; ediDate?: string; signature?: string; status?: string; receiptUrl?: string }) {
    if (!b?.orderId || !b.tid) return;
    if (!this.nice.verifyPayment(b)) {
      this.logger.warn(`나이스 웹훅 서명 불일치 ${b.orderId}`);
      return;
    }
    const p = await this.prisma.payment.findUnique({ where: { orderId: b.orderId } });
    if (!p) return;
    const status = b.status === 'paid' ? 'paid' : b.status === 'cancelled' || b.status === 'partialCancelled' ? 'refunded' : b.status === 'failed' ? 'failed' : null;
    if (status && (status !== 'paid' || p.amount === b.amount))
      await this.prisma.payment.update({ where: { id: p.id }, data: { status, paymentKey: b.tid, receiptUrl: b.receiptUrl ?? undefined } });
    await this.audit.log({ action: 'billing.webhook', target: 'Payment', targetId: b.orderId, diff: { status: b.status, resultCode: b.resultCode } });
  }

  // ───────── 매일 09시 루틴

  async renewDue(now = new Date()) {
    // 체험 끝: 결제 전 상태로 (자동 결제 없음)
    const trials = await this.prisma.subscription.findMany({ where: { status: 'trialing', trialEndsAt: { lte: now } } });
    for (const s of trials) {
      await this.prisma.subscription.update({ where: { id: s.id }, data: { plan: 'free', status: 'free' } });
      await this.notes.notify(s.userId, 'billing.trial-ended', {
        title: '체험 기간이 끝났어요',
        body: '웹에서 요금제를 결제하면 이어서 쓸 수 있어요.',
        link: '/settings/billing',
      });
    }
    const due = await this.prisma.subscription.findMany({
      where: { status: { in: ['active', 'past_due'] }, nextChargeAt: { lte: now } },
    });
    let paid = 0;
    let failed = 0;
    let downgraded = 0;
    for (const s of due) {
      const r = await this.renewOne(s, now);
      if (r === 'paid') paid++;
      else if (r === 'failed') failed++;
      else downgraded++;
    }
    return { trials: trials.length, paid, failed, downgraded };
  }

  /** 한 구독 갱신: 해지 예약이면 결제 전 상태로, 아니면 결제. 실패하면 1 · 3 · 5일 뒤 다시, 그 뒤 결제 전 상태로 */
  private async renewOne(s: Subscription, now = new Date()): Promise<'paid' | 'failed' | 'free'> {
    const toFree = async (why: string) => {
      await this.prisma.subscription.update({
        where: { id: s.id },
        data: { plan: 'free', status: 'free', nextChargeAt: null, failures: 0, cancelAtPeriodEnd: false, pendingPlan: null, pendingCycle: null, canceledAt: s.canceledAt ?? now },
      });
      await this.audit.log({ action: 'subscription.downgrade', target: 'Subscription', targetId: s.id, diff: { why } });
      return 'free' as const;
    };
    if (s.cancelAtPeriodEnd) return toFree('cancel');
    const plan = (s.pendingPlan ?? s.plan) as PlanKey;
    const cycle = (s.pendingCycle ?? s.cycle) as Cycle;
    const stores = (await this.account.usage(s.userId)).stores;
    const amount = chargeAmount(PLANS[plan], cycle, stores);
    const r = await this.pay(s.userId, plan, cycle, amount, `${PLANS[plan].name} 정기결제`);
    const dueAt = s.currentPeriodEnd ?? s.nextChargeAt ?? now;
    if (r.ok) {
      const end = periodEnd(dueAt, cycle);
      await this.prisma.subscription.update({
        where: { id: s.id },
        data: { plan, cycle, status: 'active', currentPeriodStart: dueAt, currentPeriodEnd: end, nextChargeAt: end, failures: 0, pendingPlan: null, pendingCycle: null },
      });
      return 'paid';
    }
    const failures = s.failures + 1;
    const next = nextRetryAt(dueAt, failures);
    if (!next) {
      await this.notes.notify(s.userId, 'billing.downgraded', {
        title: '결제가 계속 실패해 이용이 멈췄어요',
        body: '데이터는 그대로예요. 결제수단을 바꾸고 다시 결제하면 이어서 쓸 수 있어요.',
        link: '/settings/billing',
      });
      return toFree('payment_failed');
    }
    await this.prisma.subscription.update({ where: { id: s.id }, data: { status: 'past_due', failures, nextChargeAt: next } });
    await this.notes.notify(s.userId, 'billing.failed', {
      title: '구독 결제가 실패했어요',
      body: `${r.reason ?? ''} ${next.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}에 다시 시도해요.`.trim(),
      link: '/settings/billing',
    });
    return 'failed';
  }
}

export function paymentView(p: { id: string; userId: string; amount: number; plan: string; status: 'paid' | 'failed' | 'refunded'; paidAt: Date; receiptUrl: string | null }) {
  return {
    id: p.id,
    userId: p.userId,
    amount: p.amount,
    plan: (isPlanKey(p.plan) ? p.plan : 'free') as PlanKey,
    status: p.status,
    paidAt: p.paidAt.toISOString(),
    receiptUrl: p.receiptUrl,
  };
}
