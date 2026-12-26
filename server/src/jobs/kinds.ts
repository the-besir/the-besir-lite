import type { ChannelKey } from '@lite/shared';

/**
 * 작업 종류 (docs/PLAN.md 8.4 · 9.1).
 * 브라우저 작업은 맥미니 수집기가, ai.* 는 맥미니 구독 AI(또는 AI_VIA 가 local 이 아니면 서버)가 처리한다.
 */
export const DELIVERY = ['bm', 'cpe', 'ygy', 'bdtg', 'ddg'] as const;
export type DeliveryChannel = (typeof DELIVERY)[number];

export const BROWSER_KINDS = [
  'naver.login',
  'naver.place-stats',
  'naver.reviews',
  /** 로그인 없이 공개 리뷰 읽기 (매장 등록 직후, 연결 전) */
  'naver.public-reviews',
  'naver.review-reply',
  ...DELIVERY.flatMap((c) => [
    `delivery.${c}.login`,
    `delivery.${c}.reviews`,
    `delivery.${c}.review-reply`,
    `delivery.${c}.sales`,
  ]),
  /** POS 매출 (라이트): 로그인 · 기간 영수증. 연동 코드는 수집기 src/pos-lite/vendors/<PosVendor.key>.ts */
  'pos.login',
  'pos.sales',
  /** 처음 보는 POS: 맥미니 builder 가 Claude Code 로 연동 코드를 만들어 수집기 레포에 올리고 수집기를 다시 띄운다 */
  'pos.build',
  'profile.delete',
] as const;

export const AI_KINDS = [
  'ai.post-write',
  'ai.reply-draft',
  'ai.reply-redo',
  'ai.review-label',
  'ai.store-summary',
  'ai.weekly-report',
  'ai.trial',
] as const;
export type AiKind = (typeof AI_KINDS)[number];

/** 작을수록 먼저. 로그인(사장님이 기다림) → 답글 등록 → 리뷰 수집 → 지표 · 매출 */
export function browserPriority(kind: string): number {
  if (kind.endsWith('.login')) return 1;
  if (kind.endsWith('.review-reply')) return 2;
  if (kind.endsWith('reviews')) return 3;
  if (kind === 'profile.delete') return 5;
  if (kind === 'pos.build') return 7;
  return 4;
}

export const AI_PRIORITY: Record<AiKind, number> = {
  'ai.post-write': 1,
  'ai.reply-redo': 1,
  'ai.reply-draft': 2,
  'ai.review-label': 3,
  'ai.store-summary': 4,
  'ai.weekly-report': 4,
  'ai.trial': 5,
};

type Action = 'login' | 'reviews' | 'review-reply' | 'stats';

/** 채널 · 할 일 → 작업 종류. 브라우저로 하지 않는 채널(ig · th)이면 null */
export function kindFor(ch: ChannelKey, action: Action): string | null {
  if (ch === 'naver')
    return action === 'stats' ? 'naver.place-stats' : `naver.${action}`;
  if ((DELIVERY as readonly string[]).includes(ch))
    return action === 'stats' ? null : `delivery.${ch}.${action}`;
  if (ch === 'pos')
    return action === 'login' ? 'pos.login' : null;
  return null;
}

/** 작업 종류 → 채널 (naver.reviews → naver, delivery.bm.reviews → bm) */
export function channelOfKind(kind: string): ChannelKey | null {
  if (kind.startsWith('naver.')) return 'naver';
  const m = /^delivery\.(\w+)\./.exec(kind);
  if (m) return m[1] as ChannelKey;
  if (kind.startsWith('pos.')) return 'pos';
  return null;
}

export const isLoginKind = (k: string) => k.endsWith('.login');
export const isReplyKind = (k: string) => k.endsWith('.review-reply');
export const isReviewsKind = (k: string) =>
  k === 'naver.reviews' || k === 'naver.public-reviews' || /^delivery\.\w+\.reviews$/.test(k);
