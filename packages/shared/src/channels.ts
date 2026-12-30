/** 연결 채널. 처리 주체(via)는 docs/PLAN.md 7.1 */

export type ChannelKey = 'naver' | 'ig' | 'th' | 'bm' | 'cpe' | 'ygy' | 'bdtg' | 'ddg' | 'pos';

/** 리뷰 · 댓글이 들어오는 채널 (pos 제외) */
export type InboxChannel = Exclude<ChannelKey, 'pos'>;

export interface ChannelMeta {
  key: ChannelKey;
  label: string;
  short: string;
  /** 브랜드 색 (배지 · 아이콘 바탕) */
  color: string;
  /** mac: 맥미니 브라우저, api: 서버 공식 API */
  via: 'mac' | 'api';
  /** 1: 1차, 2: 배달앱 리뷰, 3: 매출 */
  phase: 1 | 2 | 3;
  /** 연결 방식 */
  auth: 'password' | 'oauth';
  /** 답글 길이 */
  reply?: { min: number; max: number };
}

export const CHANNELS: Record<ChannelKey, ChannelMeta> = {
  naver: { key: 'naver', label: '네이버 플레이스', short: '네이버', color: '#03C75A', via: 'mac', phase: 1, auth: 'password', reply: { min: 15, max: 500 } },
  ig: { key: 'ig', label: '인스타그램', short: '인스타', color: '#E1306C', via: 'api', phase: 1, auth: 'oauth', reply: { min: 2, max: 300 } },
  th: { key: 'th', label: '스레드', short: '스레드', color: '#111111', via: 'api', phase: 1, auth: 'oauth', reply: { min: 2, max: 300 } },
  bm: { key: 'bm', label: '배달의민족', short: '배민', color: '#2AC1BC', via: 'mac', phase: 2, auth: 'password', reply: { min: 1, max: 1000 } },
  cpe: { key: 'cpe', label: '쿠팡이츠', short: '쿠팡이츠', color: '#00A5F0', via: 'mac', phase: 2, auth: 'password', reply: { min: 1, max: 1000 } },
  ygy: { key: 'ygy', label: '요기요', short: '요기요', color: '#FA0050', via: 'mac', phase: 2, auth: 'password', reply: { min: 1, max: 1000 } },
  bdtg: { key: 'bdtg', label: '배달특급', short: '배달특급', color: '#5B2EFF', via: 'mac', phase: 2, auth: 'password', reply: { min: 1, max: 1000 } },
  ddg: { key: 'ddg', label: '땡겨요', short: '땡겨요', color: '#FF6B00', via: 'mac', phase: 2, auth: 'password', reply: { min: 1, max: 1000 } },
  pos: { key: 'pos', label: 'POS 매출', short: 'POS', color: '#6366F1', via: 'mac', phase: 3, auth: 'password' },
};

export const CHANNEL_KEYS = Object.keys(CHANNELS) as ChannelKey[];

/** 지금 단계에서 켤 채널 (LITE_PHASE 환경변수와 같은 값) */
export function channelsUpTo(phase: 1 | 2 | 3): ChannelMeta[] {
  return CHANNEL_KEYS.map((k) => CHANNELS[k]).filter((c) => c.phase <= phase);
}

/**
 * 맥미니 수집기가 매출(주문 · 정산)을 가져올 수 있는 배달앱 (배민 · 쿠팡이츠 · 요기요 · 배달특급).
 * 이 채널은 LITE_PHASE 와 상관없이 연결할 수 있다(리뷰는 아직, 매출만)
 */
export const DELIVERY_SALES: ChannelKey[] = ['bm', 'cpe', 'ygy', 'bdtg'];
export const hasDeliverySales = (ch: string) => (DELIVERY_SALES as string[]).includes(ch);

/** 매출을 가져오는 채널 (배달앱 + POS). POS 도 LITE_PHASE 와 상관없이 연결할 수 있다 */
/**
 * 맥미니 수집기가 리뷰를 가져오는 배달앱 (2026-12-27). 매출처럼 LITE_PHASE 와 상관없이 연결되면 리뷰도 가져온다.
 * 답글도 네 곳 모두 (2026-12-30). 자동 답글은 연결마다 매장 설정 autoReplies(배달앱은 기본 꺼짐)를 켠 뒤에 쓰인 리뷰에만
 */
export const DELIVERY_REVIEWS: ChannelKey[] = ['bm', 'cpe', 'ygy', 'bdtg'];
export const hasDeliveryReviews = (ch: string) => (DELIVERY_REVIEWS as string[]).includes(ch);

/**
 * 리뷰 · 댓글 가져오기와 자동 답글 시각 (2026-12-30, 모든 채널 같게). 서버 루틴과 설정 화면이 이 값을 함께 쓴다.
 * 가져오기 1시간마다 → 가져오고 10분 지나면 → 10분마다 확인할 때 등록 대기 → 맥미니 · Meta API 가 등록
 */
export const AUTO_REPLY_TIMING = {
  /** 가져오기 간격 (분) */
  collectMin: 60,
  /** 가져온 뒤 이만큼 지나야 자동 답글 (분) */
  replyAfterMin: 10,
  /** 자동 답글 확인 간격 (분, 서버 루틴이 10분마다) */
  checkEveryMin: 10,
  /** 댓글: 가져오고 이보다 오래 지나면 자동으로 달지 않는다 (시간) */
  commentLateHours: 3,
} as const;

/** 자동 답글을 켤 수 있는 연결 (답글을 실제로 달 수 있는 곳) */
export type AutoReplyChannel = 'naver' | 'ig' | 'th' | 'bm' | 'cpe' | 'ygy' | 'bdtg';
export const AUTO_REPLY_CHANNELS: AutoReplyChannel[] = ['naver', 'ig', 'th', 'bm', 'cpe', 'ygy', 'bdtg'];
export const isAutoReplyChannel = (ch: string): ch is AutoReplyChannel => (AUTO_REPLY_CHANNELS as string[]).includes(ch);

export const SALES_CHANNELS: ChannelKey[] = [...DELIVERY_SALES, 'pos'];
export const hasSales = (ch: string) => (SALES_CHANNELS as string[]).includes(ch);
