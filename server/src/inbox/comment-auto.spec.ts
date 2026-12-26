import { asksFact, commentAutoAt, commentAutoDue } from './comment-auto';

const w = new Date('2026-12-27T10:00:00Z');

describe('commentAutoAt', () => {
  it('댓글이 달린 뒤 50 ~ 60분 사이, 같은 댓글은 늘 같은 시각', () => {
    const offs = Array.from({ length: 200 }, (_, i) => {
      const at = commentAutoAt(`c-${i}`, w);
      expect(commentAutoAt(`c-${i}`, w)).toBe(at);
      return (at - w.getTime()) / 60_000;
    });
    expect(Math.min(...offs)).toBeGreaterThanOrEqual(50);
    expect(Math.max(...offs)).toBeLessThanOrEqual(60);
    expect(offs.filter((m) => m < 55).length).toBeGreaterThan(60);
    expect(offs.filter((m) => m >= 55).length).toBeGreaterThan(60);
  });
});

describe('commentAutoDue', () => {
  const at = commentAutoAt('x', w);
  const since = '2026-12-27T09:00:00Z';
  it('정한 시각 전에는 안 단다', () => {
    expect(commentAutoDue('x', w, at - 1, since)).toBe(false);
    expect(commentAutoDue('x', w, at, since)).toBe(true);
  });
  it('3시간 넘게 늦으면 안 단다', () => {
    expect(commentAutoDue('x', w, at + 3 * 3600_000 + 1, since)).toBe(false);
  });
  it('켜지 않았거나 켠 시각보다 먼저 달린 댓글은 안 단다', () => {
    expect(commentAutoDue('x', w, at, null)).toBe(false);
    expect(commentAutoDue('x', w, at, '2026-12-27T10:30:00Z')).toBe(false);
  });
});

describe('asksFact', () => {
  it('사실을 묻는 질문은 사장님이 직접', () => {
    expect(asksFact('주차 가능한가요?')).toBe(true);
    expect(asksFact('몇시까지 영업하나요')).toBe(true);
  });
  it('칭찬 · 일반 댓글은 아니다', () => {
    expect(asksFact('너무 맛있어요!')).toBe(false);
    expect(asksFact('또 갈게요?')).toBe(false);
  });
});
