import { parseCaptions } from './caption';
import { extractJson } from './json';
import { parseLabels } from './label';
import { fitReply, parseDraftBatch } from './reply';
import { parseReport, parseSummary } from './summary';

describe('fitReply (채널 길이)', () => {
  it('머리말 · 따옴표를 벗긴다', () => {
    expect(fitReply('답글: "맛있게 드셔 주셔서 정말 감사합니다! 또 뵐게요."', 'naver')).toBe('맛있게 드셔 주셔서 정말 감사합니다! 또 뵐게요.');
  });
  it('네이버는 15자보다 짧으면 버린다', () => {
    expect(fitReply('감사합니다!', 'naver')).toBeNull();
    expect(fitReply('감사합니다!', 'ig')).toBe('감사합니다!');
  });
  it('최대 길이를 넘으면 문장 끝에서 자른다', () => {
    const s = '정말 감사합니다. '.repeat(60);
    const out = fitReply(s, 'ig')!;
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.endsWith('.')).toBe(true);
    expect(fitReply('가'.repeat(600), 'naver')!.length).toBe(500);
  });
  it('금지어를 지운다', () => {
    expect(fitReply('다음에 오시면 서비스 드릴게요. 감사합니다!', 'ig', ['서비스'])).toBe('다음에 오시면 드릴게요. 감사합니다!');
  });
});

describe('parseDraftBatch', () => {
  const items = [
    { i: 0, channel: 'naver' as const },
    { i: 1, channel: 'ig' as const },
  ];
  it('코드 울타리 · 설명이 섞여도 읽고, 짧은 것 · 중복은 버리고 3개까지', () => {
    const text = '여기 있어요\n```json\n[{"i":0,"drafts":["방문해 주셔서 감사해요! 다음에도 맛있게 준비할게요.","짧음","방문해 주셔서 감사해요! 다음에도 맛있게 준비할게요.","좋은 리뷰 남겨 주셔서 힘이 납니다. 또 뵐게요!"]},{"i":1,"drafts":["고마워요!","또 놀러 오세요 😊","좋아요","네 번째"]},{"i":7,"drafts":["모르는 i"]}]\n```';
    const m = parseDraftBatch(text, items);
    expect(m.get(0)).toEqual(['방문해 주셔서 감사해요! 다음에도 맛있게 준비할게요.', '좋은 리뷰 남겨 주셔서 힘이 납니다. 또 뵐게요!']);
    expect(m.get(1)).toHaveLength(3);
    expect(m.has(7)).toBe(false);
  });
  it('{items:[...]} 모양도', () => {
    expect(parseDraftBatch('{"items":[{"i":1,"drafts":["감사해요!"]}]}', items).get(1)).toEqual(['감사해요!']);
  });
  it('JSON 이 아니면 빈 결과', () => {
    expect(parseDraftBatch('죄송해요', items).size).toBe(0);
  });
});

describe('extractJson', () => {
  it('문자열 안의 괄호에 속지 않는다', () => {
    expect(extractJson('답: {"a":"[x]","b":[1,{"c":"}"}]} 끝')).toEqual({ a: '[x]', b: [1, { c: '}' }] });
  });
  it('앞의 깨진 조각을 건너뛴다', () => {
    expect(extractJson('[oops {"ok":true}')).toEqual({ ok: true });
  });
});

describe('라벨 · 캡션 · 요약', () => {
  it('parseLabels: 모르는 감정 · 주제 · 범위 밖 i 를 버린다', () => {
    const L = parseLabels('[{"i":0,"s":"neg","t":["맛","우주"],"n":"너무 짜요"},{"i":1,"s":"pos","t":[],"n":"x"},{"i":5,"s":"pos"},{"i":2,"s":"angry"}]', 3);
    expect(L).toEqual([
      { i: 0, s: 'neg', t: ['맛'], n: '너무 짜요' },
      { i: 1, s: 'pos', t: [], n: null },
    ]);
  });
  it('parseCaptions: # 떼고 3개까지, 본문 없으면 버림', () => {
    const d = parseCaptions('[{"title":"메뉴","caption":"새 메뉴 나왔어요","hashtags":["#성수맛집","카페 "]},{"caption":""},{"caption":"b"},{"caption":"c"},{"caption":"d"}]');
    expect(d).toHaveLength(3);
    expect(d[0]).toEqual({ title: '메뉴', caption: '새 메뉴 나왔어요', hashtags: ['성수맛집', '카페'] });
    expect(d[1].title).toBe('2안');
  });
  it('parseSummary · parseReport', () => {
    expect(parseSummary('{"praise":["맛"],"complaints":[],"todo":["대기 안내"]}')).toEqual({ praise: ['맛'], complaints: [], todo: ['대기 안내'] });
    expect(parseSummary('{}')).toBeNull();
    expect(parseReport('{"summary":"좋았어요"}')?.title).toBe('이번 주 리포트');
  });
});
