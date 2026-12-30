import { asksFact, commentAutoDue, isQuestion } from './comment-auto';

const w = new Date('2026-12-27T10:00:00Z');

describe('commentAutoDue', () => {
  const got = new Date('2026-12-27T10:30:00Z'); // 가져온 시각
  const since = '2026-12-27T09:00:00Z';
  const min = 60_000;
  it('가져오고 10분이 지나야 단다', () => {
    expect(commentAutoDue(got, w, got.getTime() + 9 * min, since)).toBe(false);
    expect(commentAutoDue(got, w, got.getTime() + 10 * min, since)).toBe(true);
  });
  it('3시간 넘게 늦으면 안 단다', () => {
    expect(commentAutoDue(got, w, got.getTime() + 10 * min + 3 * 3600_000 + 1, since)).toBe(false);
  });
  it('켜지 않았거나 켠 시각보다 먼저 달린 댓글은 안 단다', () => {
    expect(commentAutoDue(got, w, got.getTime() + 10 * min, null)).toBe(false);
    expect(commentAutoDue(got, w, got.getTime() + 10 * min, '2026-12-27T10:30:00Z')).toBe(false);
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

describe('isQuestion', () => {
  it('질문', () => {
    for (const s of [
      '주차 되나요',
      '몇시까지 해요?',
      '가격 얼마예요',
      '포장 가능한가요ㅎㅎ',
      '여기 어디에요',
      '언제 오픈해요~',
      '혹시 단체석 있나',
      '맛있겠죠',
      '배달도 되나여',
    ])
      expect([s, isQuestion(s)]).toEqual([s, true]);
  });
  it('질문이 아닌 댓글', () => {
    for (const s of [
      '너무 맛있어요!',
      '또 갈게요',
      '최고 👍',
      '사장님 친절하세요ㅎㅎ',
      '쭈꾸미 존맛',
      '다음에 가족이랑 올게요',
    ])
      expect([s, isQuestion(s)]).toEqual([s, false]);
  });
});
