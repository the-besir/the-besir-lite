import { failStreakAlert, parsePlaceStats, parseReviews } from './results';

describe('맥미니 결과 읽기', () => {
  it('리뷰: externalId 없는 것은 버리고, 별점은 0~5 정수, 답글이 있으면 같이', () => {
    const L = parseReviews({
      reviews: [
        { externalId: 'r1', author: '손님', rating: '4.6', body: ' 맛있어요 ', writtenAt: '2026-12-17T10:00:00+09:00', reply: '감사합니다', keywords: ['데이트'] },
        { externalId: 22, rating: null, body: '', reply: { body: '고마워요', at: '2026-12-18T00:00:00Z' } },
        { author: 'x', body: 'id 없음' },
      ],
    });
    expect(L).toHaveLength(2);
    expect(L[0]).toMatchObject({ externalId: 'r1', rating: 5, body: '맛있어요', reply: '감사합니다', tags: ['데이트'] });
    expect(L[1]).toMatchObject({ externalId: '22', rating: null, reply: '고마워요' });
    expect(L[1].replyAt?.toISOString()).toBe('2026-12-18T00:00:00.000Z');
  });
  it('지표: 못 읽은 칸은 null (0 으로 바꾸지 않음)', () => {
    expect(parsePlaceStats({ visitorReviews: 120, blogReviews: null, rating: '4.52' })).toEqual({ visitorReviews: 120, blogReviews: null, rating: 4.52 });
  });
  it('모양이 틀리면 빈 목록', () => {
    expect(parseReviews(null)).toEqual([]);
    expect(parseReviews({ reviews: 'x' })).toEqual([]);
  });
});

describe('failStreakAlert', () => {
  it('막 3번째 연속 실패일 때만 알린다', () => {
    expect(failStreakAlert(['failed', 'failed', 'failed', 'done'])).toBe('fail');
    expect(failStreakAlert(['failed', 'failed', 'failed'])).toBe('fail');
    expect(failStreakAlert(['failed', 'failed', 'failed', 'failed'])).toBeNull();
    expect(failStreakAlert(['failed', 'failed', 'done'])).toBeNull();
  });
  it('3번 넘게 실패한 뒤 성공하면 회복을 알린다', () => {
    expect(failStreakAlert(['done', 'failed', 'failed', 'failed'])).toBe('recover');
    expect(failStreakAlert(['done', 'failed', 'failed', 'done'])).toBeNull();
  });
});
