import { canLease, isOnline, leastLoaded, needsAssign, staleWorkers, type WorkerLoad } from './lease-rules';
import { browserPriority, channelOfKind, isReviewsKind, kindFor } from './kinds';

describe('lease 배정 규칙', () => {
  it('연결 없는 일은 누구나', () => {
    expect(canLease({ connectionId: null, connWorkerId: null, pinWorkerId: null }, 'A')).toBe(true);
  });
  it('담당 맥이 있으면 그 맥만', () => {
    const j = { connectionId: 'c1', connWorkerId: 'A', pinWorkerId: null };
    expect(canLease(j, 'A')).toBe(true);
    expect(canLease(j, 'B')).toBe(false);
    expect(needsAssign(j)).toBe(false);
  });
  it('담당이 없는 새 연결은 가져간 맥이 맡는다', () => {
    const j = { connectionId: 'c1', connWorkerId: null, pinWorkerId: null };
    expect(canLease(j, 'B')).toBe(true);
    expect(needsAssign(j)).toBe(true);
  });
  it('pinWorkerId(프로필 삭제)는 그 맥만', () => {
    expect(canLease({ connectionId: null, connWorkerId: null, pinWorkerId: 'A' }, 'B')).toBe(false);
    expect(canLease({ connectionId: null, connWorkerId: null, pinWorkerId: 'A' }, 'A')).toBe(true);
  });
});

describe('맥 옮기기', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const ago = (min: number) => new Date(now - min * 60_000);
  const W: WorkerLoad[] = [
    { id: 'A', kind: 'browser', lastSeenAt: ago(1), revokedAt: null, accounts: 30 },
    { id: 'B', kind: 'browser', lastSeenAt: ago(3), revokedAt: null, accounts: 10 },
    { id: 'C', kind: 'browser', lastSeenAt: ago(7 * 60), revokedAt: null, accounts: 5 },
    { id: 'D', kind: 'ai', lastSeenAt: ago(9 * 60), revokedAt: null, accounts: 0 },
    { id: 'E', kind: 'browser', lastSeenAt: ago(1), revokedAt: new Date(now), accounts: 2 },
  ];
  it('6시간 넘게 끊긴 브라우저 맥 · 회수된 맥', () => {
    expect(staleWorkers(W, now).map((w) => w.id)).toEqual(['C', 'E']);
  });
  it('살아 있는 맥 중 계정이 가장 적은 곳', () => {
    expect(leastLoaded(W, [], now)).toBe('B');
    expect(leastLoaded(W, ['B'], now)).toBe('A');
    expect(leastLoaded(W, ['A', 'B'], now)).toBeNull();
  });
  it('online 은 10분 안', () => {
    expect(isOnline({ lastSeenAt: ago(9) }, now)).toBe(true);
    expect(isOnline({ lastSeenAt: ago(11) }, now)).toBe(false);
    expect(isOnline({ lastSeenAt: null }, now)).toBe(false);
  });
});

describe('작업 종류', () => {
  it('채널 → 종류', () => {
    expect(kindFor('naver', 'login')).toBe('naver.login');
    expect(kindFor('naver', 'stats')).toBe('naver.place-stats');
    expect(kindFor('bm', 'review-reply')).toBe('delivery.bm.review-reply');
    expect(kindFor('pos', 'login')).toBe('pos.login');
    expect(kindFor('ig', 'reviews')).toBeNull();
  });
  it('종류 → 채널 · 우선순위', () => {
    expect(channelOfKind('delivery.cpe.reviews')).toBe('cpe');
    expect(channelOfKind('naver.public-reviews')).toBe('naver');
    expect(isReviewsKind('naver.public-reviews')).toBe(true);
    expect(isReviewsKind('naver.review-reply')).toBe(false);
    expect(browserPriority('naver.login')).toBeLessThan(browserPriority('naver.review-reply'));
    expect(browserPriority('naver.review-reply')).toBeLessThan(browserPriority('naver.reviews'));
    expect(browserPriority('naver.reviews')).toBeLessThan(browserPriority('naver.place-stats'));
  });
});
