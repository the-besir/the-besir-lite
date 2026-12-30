/**
 * 배달앱 매출 수집 계획 (순수 함수).
 * - 실시간: 10분마다 어제 ~ 오늘 (늦게 바뀌는 주문 상태 · 다음 날 나오는 배민 정산까지). 쿠팡이츠는 1시간마다 (LIVE_EVERY_MIN)
 * - 최근 다시 읽기: 매일 새벽 8일 전 ~ 2일 전 (정산 · 부분 취소 반영)
 * - 채우기: 연결하면 3년 전까지 거꾸로(최근 것 먼저) 채널마다 정한 크기로 끊어 하나씩. 끝나면 다음 구간을 바로 쌓는다
 */
export const SALES_YEARS = 3;

/** 한 번에 읽는 날 수: 배민은 100건씩 여러 번이라 한 달, 요기요는 사이트 한도 3개월, 배달특급은 3년도 한 번에 되지만 1년 */
// 쿠팡이츠는 10건씩 20초 간격이라(빨리 부르면 막힘) 작업 하나(임대 10분)에 10일씩
// POS 는 영수증이 하루 수백 장이라 한 달씩
export const CHUNK_DAYS: Record<string, number> = { bm: 31, cpe: 10, ygy: 90, bdtg: 365, pos: 31 };

export interface SalesState {
  /** 거꾸로 채울 다음 구간의 끝 날짜 */
  backTo: string;
  /** 여기까지 채우면 끝 (연결한 날의 3년 전) */
  floor: string;
  doneAt?: string | null;
  /** 마지막으로 매출을 받은 시각 · 그때 주문 수 */
  lastAt?: string | null;
  orders?: number;
}

export const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** 연결했을 때: 실시간이 어제 · 오늘을 맡으니 채우기는 그저께부터 */
export function initialState(today: string): SalesState {
  const floor = addDays(today, -365 * SALES_YEARS - 1);
  return { backTo: addDays(today, -2), floor, doneAt: null, lastAt: null, orders: 0 };
}

export function readState(v: unknown, today: string): SalesState {
  if (!v || typeof v !== 'object') return initialState(today);
  const s: Partial<SalesState> = v;
  if (typeof s.backTo !== 'string' || typeof s.floor !== 'string') return initialState(today);
  return { ...s, backTo: s.backTo, floor: s.floor };
}

/** 다음 채우기 구간. 다 채웠으면 null */
export function nextChunk(s: SalesState, channel: string): { from: string; to: string } | null {
  if (s.doneAt || s.backTo < s.floor) return null;
  const size = CHUNK_DAYS[channel] ?? 31;
  const from = addDays(s.backTo, -(size - 1));
  return { from: from < s.floor ? s.floor : from, to: s.backTo };
}

/** 채우기 한 구간이 끝났을 때 상태. 사이트 한도에 걸렸거나(beforeLimit) 바닥까지 왔으면 끝 */
export function afterChunk(s: SalesState, done: { from: string }, beforeLimit: boolean, now: Date): SalesState {
  const backTo = addDays(done.from, -1);
  const finished = beforeLimit || backTo < s.floor;
  return { ...s, backTo, doneAt: finished ? now.toISOString() : null };
}

export const liveRange = (today: string) => ({ from: addDays(today, -1), to: today });
export const recentRange = (today: string) => ({ from: addDays(today, -8), to: addDays(today, -2) });

/**
 * 채널마다 실시간 매출 주기(분, 10의 배수). 없으면 10분.
 * 쿠팡이츠는 자주 부르면 주문 조회를 막아서(2026-12-27 ~ 403 Access Denied, 3년 채우기를 몇 시간에 몰아 부른 뒤) 1시간마다.
 * 사장님이 매출 화면에서 [지금 가져오기]를 누르면 주기와 상관없이 바로 읽는다
 */
export const LIVE_EVERY_MIN: Record<string, number> = { cpe: 60 };

/** 이번 10분 칸에 실시간 매출을 읽을 차례인지 (KST 자정부터 센 10분 칸) */
export function liveDue(channel: string, now: Date): boolean {
  const every = LIVE_EVERY_MIN[channel] ?? 10;
  if (every <= 10) return true;
  const slot = Math.floor(((now.getTime() + 9 * 3_600_000) % 86_400_000) / 600_000);
  return slot % Math.round(every / 10) === 0;
}

/** 막히기 쉬운 채널: 실패해도 바로 다시 시도하지 않고(다음 주기에), 3년 채우기도 주기마다 한 구간씩 */
export const SLOW_CHANNELS = new Set(['cpe']);
