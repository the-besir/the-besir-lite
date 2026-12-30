import {
  CHANNELS,
  PLANS,
  type AutoReplyChannel,
  type ChannelKey,
  type PlanKey,
  type PlanMeta,
  type Sentiment,
  type ToneSettings,
} from '@lite/shared';

/**
 * 요금제 한도 (docs/PLAN.md 4장, 순수 함수 · limits.spec.ts).
 * 화면 · 서버가 같은 판단을 하도록 여기서만 정한다.
 */

export interface SubLike {
  plan: string;
  status: string;
  trialEndsAt: Date | null;
}

/** 지금 실제로 쓰는 요금제. 결제 전 · 체험이 끝났거나 해지가 끝났으면 free(모든 기능 막힘) */
export function effectivePlan(s: SubLike | null | undefined, now = new Date()): PlanMeta {
  if (!s) return PLANS.free;
  if (s.status === 'free' || s.status === 'canceled') return PLANS.free;
  if (s.status === 'trialing' && (!s.trialEndsAt || s.trialEndsAt <= now)) return PLANS.free;
  return PLANS[s.plan as PlanKey] ?? PLANS.free;
}

export const isPlanKey = (k: string): k is PlanKey => k in PLANS;

/** 매장 하나 더 만들 수 있는지. extra: 추가 요금이 붙는 매장 */
export function canAddStore(plan: PlanMeta, current: number): { ok: boolean; extra: boolean; reason?: string } {
  if (plan.stores == null || current < plan.stores) return { ok: true, extra: false };
  if (plan.extraStore != null) return { ok: true, extra: true };
  return {
    ok: false,
    extra: false,
    reason: plan.key === 'free' ? '먼저 홈에서 카드를 등록해 주세요.' : `${plan.name} 요금제는 매장 ${plan.stores}개까지예요.`,
  };
}

/** 이번 달 남은 수. null = 무제한 */
export function remaining(limit: number | null, used: number): number | null {
  if (limit == null) return null;
  return Math.max(0, limit - used);
}

export const aiRepliesLeft = (plan: PlanMeta, used: number) => remaining(plan.aiReplies, used);
export const aiPostsLeft = (plan: PlanMeta, used: number) => remaining(plan.aiPosts, used);

/** 남은 한도 안에서 몇 개까지 (null 이면 want 그대로) */
export function takeWithin(left: number | null, want: number): number {
  return left == null ? want : Math.min(left, want);
}

/** 이 요금제로 그 채널을 연결할 수 있는지 */
export function allowsChannel(plan: PlanMeta, ch: ChannelKey, salesAddon = false): boolean {
  if (plan.key === 'free') return false;
  if (ch === 'naver') return true;
  if (ch === 'ig' || ch === 'th') return plan.sns;
  if (ch === 'pos') return plan.sales === 'included' || (plan.sales === 'addon' && salesAddon);
  return CHANNELS[ch].phase === 2 ? plan.delivery : false;
}

export function channelBlockedReason(plan: PlanMeta, ch: ChannelKey): string {
  if (plan.key === 'free') return '먼저 홈에서 카드를 등록해 주세요.';
  return `${CHANNELS[ch].label} 연결은 지금 요금제(${plan.name})로는 쓸 수 없어요.`;
}

export const allowsAutoReply = (plan: PlanMeta) => plan.autoReply;

/** 결제 금액: 요금제 + 추가 매장. 연간은 추가 매장도 10개월치 */
export function chargeAmount(plan: PlanMeta, cycle: 'monthly' | 'yearly', storeCount: number): number {
  const base = cycle === 'yearly' ? plan.yearly : plan.monthly;
  if (plan.stores == null || plan.extraStore == null) return base;
  const extra = Math.max(0, storeCount - plan.stores);
  return base + extra * plan.extraStore * (cycle === 'yearly' ? 10 : 1);
}

/** 월 환산 금액 (MRR) */
export function monthlyValue(plan: PlanMeta, cycle: string): number {
  return cycle === 'yearly' ? Math.round(plan.yearly / 12) : plan.monthly;
}

export const PLAN_RANK: Record<PlanKey, number> = { free: 0, plus: 1 };

/** 남은 기간 일할: 올리기는 (새 금액 - 지금 금액) × 남은 비율 */
export function prorate(
  from: number,
  to: number,
  periodStart: Date,
  periodEnd: Date,
  now = new Date(),
): number {
  const total = periodEnd.getTime() - periodStart.getTime();
  if (total <= 0 || to <= from) return 0;
  const left = Math.min(1, Math.max(0, (periodEnd.getTime() - now.getTime()) / total));
  return Math.round(((to - from) * left) / 10) * 10;
}

/** 정기결제 실패 뒤 다시 시도할 때: 결제일에서 1 · 3 · 5일 뒤. 그 뒤로는 null(결제 전 상태로 내림) */
export const RETRY_DAYS = [1, 3, 5];
export function nextRetryAt(dueAt: Date, failures: number): Date | null {
  const d = RETRY_DAYS[failures - 1];
  return d == null ? null : new Date(dueAt.getTime() + d * 86_400_000);
}

/** 자동 답글 대상: AI 가 긍정으로 본 것 + 별점이 있으면 기준 이상, 아직 답 안 함, 초안 있음.
 * 네이버 방문자 리뷰는 별점이 없는 경우가 많아 긍정이면 된다. 부정 · 아쉬움 · 중립은 늘 사장님이 확인 */
export function autoReplyEligible(
  item: { aiSentiment: string | null; rating: number | null; kind: string; replyStatus: string; drafts: string[] },
  tone: Pick<ToneSettings, 'autoReply'>,
): boolean {
  if (!tone.autoReply?.enabled) return false;
  if ((item.aiSentiment as Sentiment | null) !== 'pos') return false;
  if (item.replyStatus !== 'ready' || !item.drafts.length) return false;
  if (item.rating == null) return true;
  return item.rating >= (tone.autoReply.minRating ?? 4);
}

/** 연결마다 자동 답글 대상: 그 연결을 켰고 · 켠 뒤에 쓰인 것 + 좋은 리뷰 기준(긍정 · 별점)은 autoReplyEligible 과 같다 */
export function channelAutoReplyEligible(
  item: { channel: string; aiSentiment: string | null; rating: number | null; kind: string; replyStatus: string; drafts: string[]; writtenAt: Date },
  tone: Pick<ToneSettings, 'autoReply' | 'autoReplies'>,
): boolean {
  const c = tone.autoReplies[item.channel as AutoReplyChannel];
  if (!c?.enabled) return false;
  if (c.since && item.writtenAt.getTime() < Date.parse(c.since)) return false;
  return autoReplyEligible(item, { autoReply: { ...tone.autoReply, enabled: true } });
}

/** 자동 답글 시각이 됐는지: 설정 'HH:mm' 이 이번 루틴 칸(slotMin 분) 안 */
export function autoReplyDue(at: string, nowHm: string, slotMin = 10): boolean {
  // 'now': 시각을 정하지 않고 루틴마다(10분) 바로
  if (at === 'now') return true;
  const toMin = (s: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  const a = toMin(at);
  const n = toMin(nowHm);
  if (!Number.isFinite(a) || !Number.isFinite(n)) return false;
  return n >= a && n < a + slotMin;
}
