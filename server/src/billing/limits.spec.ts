import { PLANS } from '@lite/shared';
import {
  aiPostsLeft,
  aiRepliesLeft,
  allowsAutoReply,
  allowsChannel,
  autoReplyDue,
  autoReplyEligible,
  canAddStore,
  chargeAmount,
  effectivePlan,
  nextRetryAt,
  prorate,
  takeWithin,
} from './limits';

const now = new Date('2026-12-18T00:00:00Z');
const tone = (enabled = true, minRating = 4) => ({ autoReply: { enabled, minRating, at: '21:00' } });
const item = (o: Partial<{ aiSentiment: string | null; rating: number | null; kind: string; replyStatus: string; drafts: string[] }>) => ({
  aiSentiment: 'pos',
  rating: 5,
  kind: 'review',
  replyStatus: 'ready',
  drafts: ['감사합니다! 또 들러 주세요.'],
  ...o,
});

describe('effectivePlan', () => {
  it('체험 중이면 체험 요금제, 끝났으면 무료', () => {
    expect(effectivePlan({ plan: 'pro', status: 'trialing', trialEndsAt: new Date('2026-12-20') }, now).key).toBe('pro');
    expect(effectivePlan({ plan: 'pro', status: 'trialing', trialEndsAt: new Date('2026-12-17') }, now).key).toBe('free');
  });
  it('결제 실패(past_due)는 유예 기간 동안 그대로, 해지 · 무료 · 없음은 free', () => {
    expect(effectivePlan({ plan: 'basic', status: 'past_due', trialEndsAt: null }, now).key).toBe('basic');
    expect(effectivePlan({ plan: 'plus', status: 'canceled', trialEndsAt: null }, now).key).toBe('free');
    expect(effectivePlan(null, now).key).toBe('free');
    expect(effectivePlan({ plan: 'nope', status: 'active', trialEndsAt: null }, now).key).toBe('free');
  });
});

describe('매장 수', () => {
  it('무료는 1개까지, 베이직은 추가 요금으로 더, 플러스는 무제한', () => {
    expect(canAddStore(PLANS.free, 0)).toEqual({ ok: true, extra: false });
    expect(canAddStore(PLANS.free, 1).ok).toBe(false);
    expect(canAddStore(PLANS.basic, 1)).toEqual({ ok: true, extra: true });
    expect(canAddStore(PLANS.pro, 2)).toEqual({ ok: true, extra: false });
    expect(canAddStore(PLANS.plus, 99)).toEqual({ ok: true, extra: false });
  });
  it('결제 금액에 추가 매장이 붙는다 (연간은 10개월치)', () => {
    expect(chargeAmount(PLANS.basic, 'monthly', 1)).toBe(9900);
    expect(chargeAmount(PLANS.basic, 'monthly', 3)).toBe(9900 + 2 * 5000);
    expect(chargeAmount(PLANS.basic, 'yearly', 2)).toBe(99000 + 50000);
    expect(chargeAmount(PLANS.plus, 'monthly', 10)).toBe(29900);
  });
});

describe('월 AI 한도', () => {
  it('무료 답글 30개, 유료 무제한(null)', () => {
    expect(aiRepliesLeft(PLANS.free, 12)).toBe(18);
    expect(aiRepliesLeft(PLANS.free, 40)).toBe(0);
    expect(aiRepliesLeft(PLANS.basic, 999)).toBeNull();
  });
  it('게시글: 무료 0, 베이직 10, 플러스 무제한', () => {
    expect(aiPostsLeft(PLANS.free, 0)).toBe(0);
    expect(aiPostsLeft(PLANS.basic, 3)).toBe(7);
    expect(aiPostsLeft(PLANS.plus, 100)).toBeNull();
  });
  it('takeWithin', () => {
    expect(takeWithin(null, 10)).toBe(10);
    expect(takeWithin(3, 10)).toBe(3);
  });
});

describe('채널 · 기능', () => {
  it('네이버는 늘, 인스타 · 스레드는 sns, 배달앱은 delivery, POS 는 매출', () => {
    expect(allowsChannel(PLANS.free, 'naver')).toBe(true);
    expect(allowsChannel(PLANS.free, 'ig')).toBe(false);
    expect(allowsChannel(PLANS.basic, 'th')).toBe(true);
    expect(allowsChannel(PLANS.basic, 'bm')).toBe(false);
    expect(allowsChannel(PLANS.pro, 'cpe')).toBe(true);
    expect(allowsChannel(PLANS.pro, 'pos')).toBe(false);
    expect(allowsChannel(PLANS.pro, 'pos', true)).toBe(true);
    expect(allowsChannel(PLANS.plus, 'pos')).toBe(true);
  });
  it('자동 답글은 프로부터', () => {
    expect(allowsAutoReply(PLANS.basic)).toBe(false);
    expect(allowsAutoReply(PLANS.pro)).toBe(true);
  });
});

describe('자동 답글 대상', () => {
  it('긍정 + 별점 기준 이상 + 초안 있음만', () => {
    expect(autoReplyEligible(item({}), tone())).toBe(true);
    expect(autoReplyEligible(item({ rating: 3 }), tone())).toBe(false);
    expect(autoReplyEligible(item({ rating: 3 }), tone(true, 3))).toBe(true);
    expect(autoReplyEligible(item({ aiSentiment: 'mix' }), tone())).toBe(false);
    expect(autoReplyEligible(item({ aiSentiment: 'neg', rating: 5 }), tone())).toBe(false);
    expect(autoReplyEligible(item({ drafts: [] }), tone())).toBe(false);
    expect(autoReplyEligible(item({ replyStatus: 'posted' }), tone())).toBe(false);
    expect(autoReplyEligible(item({}), tone(false))).toBe(false);
  });
  it('별점 없는 글도 긍정이면 (네이버 방문자 리뷰는 별점이 없는 경우가 많다)', () => {
    expect(autoReplyEligible(item({ rating: null, kind: 'comment' }), tone())).toBe(true);
    expect(autoReplyEligible(item({ rating: null, kind: 'review' }), tone())).toBe(true);
    expect(autoReplyEligible(item({ rating: null, kind: 'review', aiSentiment: 'mix' }), tone())).toBe(false);
  });
  it('now 는 루틴마다 바로', () => {
    expect(autoReplyDue('now', '03:17')).toBe(true);
  });
  it('정한 시각이 이번 10분 칸에 있을 때', () => {
    expect(autoReplyDue('21:00', '21:00')).toBe(true);
    expect(autoReplyDue('21:05', '21:00')).toBe(false);
    expect(autoReplyDue('21:05', '21:10')).toBe(true);
    expect(autoReplyDue('21:00', '21:10')).toBe(false);
    expect(autoReplyDue('bad', '21:00')).toBe(false);
  });
});

describe('결제', () => {
  it('실패하면 결제일에서 1 · 3 · 5일 뒤, 그 다음은 null(무료로)', () => {
    const due = new Date('2026-12-01T00:00:00Z');
    expect(nextRetryAt(due, 1)?.toISOString()).toBe('2026-12-02T00:00:00.000Z');
    expect(nextRetryAt(due, 2)?.toISOString()).toBe('2026-12-04T00:00:00.000Z');
    expect(nextRetryAt(due, 3)?.toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(nextRetryAt(due, 4)).toBeNull();
  });
  it('올리기 일할: 남은 기간 비율만큼 차액', () => {
    const s = new Date('2026-12-01T00:00:00Z');
    const e = new Date('2026-12-31T00:00:00Z');
    expect(prorate(9900, 19900, s, e, new Date('2026-12-16T00:00:00Z'))).toBe(5000);
    expect(prorate(19900, 9900, s, e, s)).toBe(0);
    expect(prorate(9900, 19900, s, e, e)).toBe(0);
  });
});
