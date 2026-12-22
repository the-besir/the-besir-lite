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
import { TossClient, type BrandpayMethod } from './toss.client';

type Cycle = 'monthly' | 'yearly';
const periodEnd = (from: Date, c: Cycle) => addMonths(from, c === 'yearly' ? 12 : 1);
const orderId = () => `lite_${Date.now()}_${randomBytes(4).toString('hex')}`;

/** 구독 · 결제 (docs/PLAN.md 10장) */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly toss: TossClient,
    private readonly account: AccountService,
    private readonly audit: AuditService,
    private readonly notes: NotificationsService,
  ) {}

  /** 브랜드페이 결제수단 등록 확인 (redirectUrl 콜백). customerKey 는 앱이 Me.id 를 쓴다 */
  async authBrandpay(u: AuthUser, code: string, customerKey: string) {
    // 토스 안내: 주소에 온 customerKey 를 그대로 믿지 말고 로그인한 사람 것과 맞춰 본다
    if (customerKey !== u.id) throw new ForbiddenException('결제수단을 등록할 수 없어요. 다시 로그인해 주세요.');
    const r = await this.toss.authorize(customerKey, code).catch((e: Error) => {
      throw new BadRequestException(`결제수단을 확인하지 못했어요. ${e.message}`);
    });
    // 토스는 약관 동의 직후(카드를 넣기 전)에도 이 주소를 부른다. 그때는 아직 결제수단이 없으니 통과시키고,
    // 등록 창이 끝난 뒤 앱이 부르는 sync 가 결제수단을 저장한다
    if (!r.method) return { ok: true, card: null };
    await this.saveMethod(u.id, customerKey, r.method, r.accessToken);
    return { ok: true, card: { brand: r.method.brand, last4: r.method.last4 } };
  }

  /**
   * 브랜드페이에 지금 등록된 결제수단을 다시 읽어 맞춘다.
   * 등록 창 · 결제 관리 창(수단 바꾸기 · 지우기 · 탈퇴)을 닫은 뒤 앱이 부르고, METHOD_UPDATED · CUSTOMER_STATUS_CHANGED 웹훅도 부른다.
   */
  async syncBrandpay(userId: string) {
    if (!this.toss.enabled && !this.toss.fake) return this.account.subscriptionView(userId);
    const m = await this.toss.methods(userId).catch((e: Error) => {
      throw new BadRequestException(`결제수단을 확인하지 못했어요. ${e.message}`);
    });
    if (m) await this.saveMethod(userId, userId, m);
    else {
      const had = await this.prisma.billingMethod.deleteMany({ where: { userId } });
      if (had.count) await this.audit.log({ actorId: userId, action: 'billing.method.remove', target: 'User', targetId: userId });
    }
    return this.account.subscriptionView(userId);
  }

  private async saveMethod(userId: string, customerKey: string, m: BrandpayMethod, accessToken?: string) {
    const prev = await this.prisma.billingMethod.findUnique({ where: { userId } });
    const data = {
      customerKey,
      methodKeyEnc: encryptField(m.methodKey),
      brand: m.brand,
      last4: m.last4,
      ...(accessToken ? { accessTokenEnc: encryptField(accessToken) } : {}),
    };
    await this.prisma.billingMethod.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    if (decryptField(prev?.methodKeyEnc) !== m.methodKey)
      await this.audit.log({ actorId: userId, action: 'billing.method', target: 'User', targetId: userId, diff: { brand: m.brand, last4: m.last4 } });
    // 결제 실패 상태였으면 새 수단으로 바로 다시
    const s = await this.account.sub(userId);
    if (s.status === 'past_due') await this.renewOne(s);
  }

  /** 결제 한 번. 성공하면 Payment(paid), 실패하면 Payment(failed) 를 남기고 false */
  private async pay(userId: string, plan: PlanKey, cycle: Cycle, amount: number, name: string) {
    const bm = await this.prisma.billingMethod.findUnique({ where: { userId } });
    const methodKey = decryptField(bm?.methodKeyEnc);
    if (!bm || !methodKey) return { ok: false as const, reason: '결제수단이 없어요.' };
    const oid = orderId();
    try {
      const r = await this.toss.charge({ customerKey: bm.customerKey, methodKey, amount, orderId: oid, orderName: name });
      const ok = r.status === 'DONE';
      await this.prisma.payment.create({
        data: {
          userId,
          orderId: oid,
          paymentKey: r.paymentKey,
          amount,
          plan,
          cycle,
          status: ok ? 'paid' : 'failed',
          reason: ok ? null : (r.failure?.message ?? r.status),
          receiptUrl: r.receipt?.url ?? null,
        },
      });
      return ok ? { ok: true as const } : { ok: false as const, reason: r.failure?.message ?? '결제가 승인되지 않았어요.' };
    } catch (e) {
      const reason = (e as Error).message.slice(0, 300);
      await this.prisma.payment.create({ data: { userId, orderId: oid, amount, plan, cycle, status: 'failed', reason } });
      return { ok: false as const, reason };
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

  /** 토스 웹훅: 본문을 믿지 않고 paymentKey 로 다시 조회해 맞춘다 */
  async webhook(body: { eventType?: string; data?: { paymentKey?: string; orderId?: string; customerKey?: string; status?: string } }) {
    // 브랜드페이 METHOD_UPDATED · CUSTOMER_STATUS_CHANGED: { customerKey, methodKey?, status } → 토스에 다시 물어 결제수단을 맞춘다
    const ck = body?.data?.customerKey;
    if (ck && !body.data?.paymentKey) {
      const bm = await this.prisma.billingMethod.findFirst({ where: { customerKey: ck } });
      if (bm) await this.syncBrandpay(bm.userId).catch((e: Error) => this.logger.warn(`브랜드페이 웹훅 맞추기 실패: ${e.message}`));
      await this.audit.log({ action: 'billing.webhook', target: 'User', targetId: bm?.userId ?? ck, diff: { eventType: body.eventType, status: body.data?.status } });
      return { ok: true };
    }
    const key = body?.data?.paymentKey;
    if (!key || !this.toss.enabled) return { ok: true };
    const r = await this.toss.getPayment(key).catch(() => null);
    if (!r) return { ok: true };
    const status = r.status === 'DONE' ? 'paid' : r.status === 'CANCELED' || r.status === 'PARTIAL_CANCELED' ? 'refunded' : r.status === 'ABORTED' || r.status === 'EXPIRED' ? 'failed' : null;
    if (status)
      await this.prisma.payment.updateMany({
        where: { orderId: r.orderId },
        data: { status, paymentKey: r.paymentKey, receiptUrl: r.receipt?.url ?? undefined },
      });
    await this.audit.log({ action: 'billing.webhook', target: 'Payment', targetId: r.orderId, diff: { eventType: body.eventType, status: r.status } });
    return { ok: true };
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
