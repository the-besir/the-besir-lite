import { toneOf } from './views';

describe('toneOf autoReplies (연결마다 자동 답글)', () => {
  it('예전 값을 그대로 옮긴다: 네이버 = autoReply.enabled, 인스타 · 스레드 = commentAutoReply, 배달앱은 꺼짐', () => {
    const t = toneOf({ autoReply: { enabled: false }, commentAutoReply: { enabled: true, since: '2026-12-01T00:00:00.000Z' } });
    expect(t.autoReplies.naver).toEqual({ enabled: false, since: null });
    expect(t.autoReplies.ig).toEqual({ enabled: true, since: '2026-12-01T00:00:00.000Z' });
    expect(t.autoReplies.th.enabled).toBe(true);
    expect(t.autoReplies.bm.enabled).toBe(false);
    expect(t.autoReplies.bdtg.enabled).toBe(false);
  });
  it('아무 설정이 없으면 네이버만 켜짐', () => {
    const t = toneOf(null);
    expect(t.autoReplies.naver.enabled).toBe(true);
    expect(t.autoReply.enabled).toBe(true);
    expect(Object.entries(t.autoReplies).filter(([, v]) => v.enabled).map(([k]) => k)).toEqual(['naver']);
  });
  it('새 칸이 있으면 그것이 우선이고 예전 값도 맞춰 채운다', () => {
    const t = toneOf({
      autoReply: { enabled: true },
      autoReplies: { naver: { enabled: false }, th: { enabled: true, since: '2026-12-30T00:00:00.000Z' }, cpe: { enabled: true, since: 'x' } },
    });
    expect(t.autoReply.enabled).toBe(false);
    expect(t.commentAutoReply).toEqual({ enabled: true, since: '2026-12-30T00:00:00.000Z' });
    expect(t.autoReplies.cpe).toEqual({ enabled: true, since: null });
  });
});

describe('toneOf 자동 답글 대상', () => {
  it('리뷰 대상은 5 · 4 · 1(별점 상관없이), 그 밖은 4', () => {
    expect(toneOf({ autoReply: { minRating: 1 } }).autoReply.minRating).toBe(1);
    expect(toneOf({ autoReply: { minRating: 5 } }).autoReply.minRating).toBe(5);
    expect(toneOf({ autoReply: { minRating: 3 } }).autoReply.minRating).toBe(4);
  });
  it('댓글 대상은 기본 all, pos 만 따로', () => {
    expect(toneOf(null).autoReply.commentTarget).toBe('all');
    expect(toneOf({ autoReply: { commentTarget: 'pos' } }).autoReply.commentTarget).toBe('pos');
    expect(toneOf({ autoReply: { commentTarget: 'x' } }).autoReply.commentTarget).toBe('all');
  });
});
