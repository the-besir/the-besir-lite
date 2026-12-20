import { extractJson } from './json';
import { industryName } from './tone';

/**
 * 리뷰 분류 (안성깍두기 review-analysis.ts 이식, 업종 공통 주제).
 * 리뷰마다 감정 pos · neg · mix · neu + 주제 0~3개 + 불만 요지. 매장별 최대 50건 한 번에.
 */
export type AiSent = 'pos' | 'neg' | 'mix' | 'neu';
export const AI_SENTS: readonly AiSent[] = ['pos', 'neg', 'mix', 'neu'];
export const LABEL_BATCH = 50;

/** 주제는 이 이름들로만 (화면에서 묶어 세기 쉽게) */
export const TOPICS = [
  '맛',
  '양',
  '가격',
  '친절',
  '청결',
  '대기',
  '분위기',
  '메뉴',
  '배달',
  '포장',
  '주차',
  '재방문',
] as const;
const TOPIC_SET = new Set<string>(TOPICS);

export interface LabelIn {
  i: number;
  rating: number | null;
  body: string;
}
export interface Label {
  i: number;
  s: AiSent;
  t: string[];
  n: string | null;
}

export function labelInstructions(industry: string) {
  return [
    `너는 ${industryName(industry)} 매장의 리뷰 담당자다. 손님 리뷰 · 댓글을 하나씩 분류한다.`,
    's: pos(만족), neg(불만이 중심), mix(전체로는 만족하지만 아쉬운 점이 있음), neu(정보 · 판단 어려움).',
    '"아쉽다"는 말이 있어도 전체로 만족하고 사소한 아쉬움이면 mix. 별점이 낮거나 다시 안 온다는 말이면 neg.',
    `t: 이 글이 말하는 주제 0~3개. 이 중에서만: ${TOPICS.join(', ')}.`,
    'n: neg · mix 일 때 불만 요지 한 구절(20자 이내, 요약). pos · neu 면 null.',
    '응답은 JSON 배열 하나만: [{"i":0,"s":"pos","t":["맛"],"n":null}, ...]. 입력의 i 를 그대로.',
  ].join('\n');
}

export function labelInput(L: LabelIn[]) {
  return JSON.stringify(L.map((x) => ({ i: x.i, 별점: x.rating ?? undefined, 글: x.body.slice(0, 400) })));
}

export const LABEL_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      i: { type: 'integer' },
      s: { enum: AI_SENTS },
      t: { type: 'array', items: { enum: TOPICS } },
      n: { type: ['string', 'null'] },
    },
    required: ['i', 's', 't'],
  },
};

/** AI 응답 → 라벨. 모르는 값은 버린다 */
export function parseLabels(text: string, n: number): Label[] {
  const arr = extractJson(text);
  if (!Array.isArray(arr)) return [];
  const out: Label[] = [];
  for (const v of arr as Record<string, unknown>[]) {
    const i = Number(v?.i);
    const s = (typeof v?.s === 'string' ? v.s : '') as AiSent;
    if (!Number.isInteger(i) || i < 0 || i >= n || !AI_SENTS.includes(s)) continue;
    const t = (Array.isArray(v.t) ? v.t : [])
      .map((x) => String(x))
      .filter((x) => TOPIC_SET.has(x))
      .slice(0, 3);
    const note =
      typeof v.n === 'string' && v.n.trim() && (s === 'neg' || s === 'mix') ? v.n.trim().slice(0, 40) : null;
    out.push({ i, s, t, n: note });
  }
  return out;
}
