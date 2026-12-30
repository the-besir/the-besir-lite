import { PLANS } from '@lite/shared';
import {
  channelAutoReplyEligible,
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
  it('체험 중이면 체험 요금제, 끝났으면 결제 전(free)', () => {
    expect(effectivePlan({ plan: 'plus', status: 'trialing', trialEndsAt: new Date('2026-12-20') }, now).key).toBe('plus');
    expect(effectivePlan({ plan: 'plus', status: 'trialing', trialEndsAt: new Date('2026-12-17') }, now).key).toBe('free');
  });
  it('결제 실패(past_due)는 유예 기간 동안 그대로, 해지 · 결제 전 · 없음 · 옛 요금제 키는 free', () => {
    expect(effectivePlan({ plan: 'plus', status: 'past_due', trialEndsAt: null }, now).key).toBe('plus');
    expect(effectivePlan({ plan: 'plus', status: 'canceled', trialEndsAt: null }, now).key).toBe('free');
    expect(effectivePlan({ plan: 'free', status: 'free', trialEndsAt: null }, now).key).toBe('free');
    expect(effectivePlan(null, now).key).toBe('free');
    expect(effectivePlan({ plan: 'basic', status: 'active', trialEndsAt: null }, now).key).toBe('free');
  });
});

describe('요금제 금액', () => {
  it('프로 플러스 월 69,000원, 연간은 2개월 할인(10개월치)', () => {
    expect(PLANS.plus.monthly).toBe(69000);
    expect(PLANS.plus.yearly).toBe(PLANS.plus.monthly * 10);
    expect(chargeAmount(PLANS.plus, 'monthly', 10)).toBe(69000);
    expect(chargeAmount(PLANS.plus, 'yearly', 10)).toBe(690000);
  });
});

describe('매장 수', () => {
  it('결제 전에는 매장을 못 만들고, 프로 플러스는 무제한', () => {
    expect(canAddStore(PLANS.free, 0).ok).toBe(false);
    expect(canAddStore(PLANS.plus, 99)).toEqual({ ok: true, extra: false });
  });
});

describe('월 AI 한도', () => {
  it('결제 전 0개, 프로 플러스 무제한(null)', () => {
    expect(aiRepliesLeft(PLANS.free, 0)).toBe(0);
    expect(aiPostsLeft(PLANS.free, 0)).toBe(0);
    expect(aiRepliesLeft(PLANS.plus, 999)).toBeNull();
    expect(aiPostsLeft(PLANS.plus, 100)).toBeNull();
  });
  it('takeWithin', () => {
    expect(takeWithin(null, 10)).toBe(10);
    expect(takeWithin(3, 10)).toBe(3);
  });
});

describe('채널 · 기능', () => {
  it('결제 전에는 네이버까지 모두 막히고, 프로 플러스는 전부', () => {
    expect(allowsChannel(PLANS.free, 'naver')).toBe(false);
    expect(allowsChannel(PLANS.free, 'ig')).toBe(false);
    expect(allowsChannel(PLANS.plus, 'naver')).toBe(true);
    expect(allowsChannel(PLANS.plus, 'th')).toBe(true);
    expect(allowsChannel(PLANS.plus, 'cpe')).toBe(true);
    expect(allowsChannel(PLANS.plus, 'pos')).toBe(true);
  });
  it('자동 답글은 결제해야', () => {
    expect(allowsAutoReply(PLANS.free)).toBe(false);
    expect(allowsAutoReply(PLANS.plus)).toBe(true);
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
  it('실패하면 결제일에서 1 · 3 · 5일 뒤, 그 다음은 null(결제 전으로)', () => {
    const due = new Date('2026-12-01T00:00:00Z');
    expect(nextRetryAt(due, 1)?.toISOString()).toBe('2026-12-02T00:00:00.000Z');
    expect(nextRetryAt(due, 2)?.toISOString()).toBe('2026-12-04T00:00:00.000Z');
    expect(nextRetryAt(due, 3)?.toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(nextRetryAt(due, 4)).toBeNull();
  });
  it('올리기 일할: 남은 기간 비율만큼 차액', () => {
    const s = new Date('2026-12-01T00:00:00Z');
    const e = new Date('2026-12-31T00:00:00Z');
    expect(prorate(9900, 19900, s, e, new Date('2026-12-16T00:00:00Z'))).toBe(5000); // 계산만 확인 (요금제가 하나라 지금은 안 쓰임)
    expect(prorate(19900, 9900, s, e, s)).toBe(0);
    expect(prorate(9900, 19900, s, e, e)).toBe(0);
  });
});

describe('channelAutoReplyEligible', () => {
  const since = '2026-12-30T00:00:00.000Z';
  const item = { channel: 'bm', aiSentiment: 'pos', rating: 5, kind: 'review', replyStatus: 'ready', drafts: ['감사해요'], writtenAt: new Date('2026-12-30T03:00:00Z') };
  const off = { enabled: false, since: null };
  const tone = (bm: { enabled: boolean; since: string | null }, naver = { enabled: true, since: null }) => ({
    autoReply: { enabled: naver.enabled, minRating: 4, at: 'now' },
    autoReplies: { naver, ig: off, th: off, bm, cpe: off, ygy: off, bdtg: off },
  });

  it('그 연결을 꺼 두면 달지 않는다', () => {
    expect(channelAutoReplyEligible(item, tone(off))).toBe(false);
    expect(channelAutoReplyEligible({ ...item, channel: 'cpe' }, tone({ enabled: true, since }))).toBe(false);
  });
  it('켠 뒤에 쓰인 좋은 리뷰만', () => {
    const t = tone({ enabled: true, since });
    expect(channelAutoReplyEligible(item, t)).toBe(true);
    expect(channelAutoReplyEligible({ ...item, writtenAt: new Date('2026-12-29T10:00:00Z') }, t)).toBe(false);
    expect(channelAutoReplyEligible({ ...item, rating: 3 }, t)).toBe(false);
    expect(channelAutoReplyEligible({ ...item, aiSentiment: 'neg' }, t)).toBe(false);
  });
  it('연결마다 따로: 네이버를 꺼도 배민은, 켠 시각이 없으면(예전 네이버) 제한 없이', () => {
    expect(channelAutoReplyEligible(item, tone({ enabled: true, since }, off))).toBe(true);
    expect(channelAutoReplyEligible({ ...item, channel: 'naver', writtenAt: new Date('2026-01-01') }, tone(off))).toBe(true);
    expect(channelAutoReplyEligible({ ...item, channel: 'naver' }, tone(off, off))).toBe(false);
  });
});
