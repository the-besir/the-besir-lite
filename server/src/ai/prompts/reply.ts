import { CHANNELS, type InboxChannel, type ToneSettings } from '@lite/shared';
import { extractJson } from './json';
import { industryName, stripBanned, toneLines, type ToneTpl } from './tone';

/**
 * AI 답글 초안 (안성깍두기 reply-draft.ts 이식, 업종 공통).
 * 매장별로 최대 10건을 한 번에 보내고 건마다 초안 3개를 JSON 으로 받는다.
 */

export const DRAFTS_PER_ITEM = 3;
export const DRAFT_BATCH = 10;

const CH_NAME: Record<InboxChannel, string> = {
  naver: '네이버 플레이스 방문자 리뷰',
  ig: '인스타그램 게시물 댓글',
  th: '스레드 게시물 댓글',
  bm: '배달의민족 리뷰',
  cpe: '쿠팡이츠 리뷰',
  ygy: '요기요 리뷰',
  bdtg: '배달특급 리뷰',
  ddg: '땡겨요 리뷰',
};

export interface ReplyIn {
  i: number;
  channel: InboxChannel;
  rating: number | null;
  body: string;
  visitCount?: number | null;
  tags?: string[];
  /** 댓글이면 원 게시물 글 */
  postCaption?: string | null;
}

export interface StoreCtx {
  name: string;
  industry: string;
  tone: ToneSettings;
  /** 고른 말투 템플릿 */
  toneTpl?: ToneTpl | null;
  /** 최근에 단 답글 (문장이 겹치지 않게) */
  recent: string[];
}

export function replyInstructions(s: StoreCtx, opts: { hint?: string | null } = {}) {
  return [
    `너는 ${industryName(s.industry)} 매장 "${s.name}"의 사장님이다. 손님이 남긴 리뷰 · 댓글에 직접 다는 답글을 쓴다.`,
    '지킬 것:',
    ...toneLines(s.tone, s.toneTpl),
    '- 손님 글에 나온 구체적인 내용(메뉴, 동행, 상황)을 한두 가지 짚어서, 복사한 듯한 인사말이 되지 않게 쓴다.',
    '- 최근에 단 답글과 첫 문장 · 표현이 겹치지 않게 쓴다. 한 손님에게 주는 3개도 서로 다른 시작 · 구성으로.',
    '- 불만 · 아쉬운 점이 있으면 변명하지 말고 짧게 사과하고, 고치겠다고 말한다. 구체적인 보상 · 할인 · 이벤트 약속은 하지 않는다.',
    '- 모르는 사실(영업시간, 가격, 재료 원산지 등)은 지어내지 않는다.',
    '- 손님 닉네임 · 이름 · 전화번호를 쓰지 않는다.',
    '- 길이: 리뷰(네이버 · 배달앱)는 2~4문장 40~200자, 인스타 · 스레드 댓글은 1~2문장 80자 이하로 가볍게.',
    '- 답글 본문만. 따옴표 · 머리말 · 해시태그 없이.',
    opts.hint ? `- 사장님 요청: ${opts.hint.slice(0, 200)}` : '',
    '',
    `입력은 JSON 배열이다. 항목마다 서로 다른 답글 ${DRAFTS_PER_ITEM}개를 만든다.`,
    '응답은 JSON 배열 하나만: [{"i":0,"drafts":["…","…","…"]}, ...]. 입력의 i 를 그대로.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function replyInput(s: StoreCtx, L: ReplyIn[]) {
  return JSON.stringify({
    최근답글: s.recent.length ? s.recent.slice(0, 8) : undefined,
    글: L.map((x) => ({
      i: x.i,
      채널: CH_NAME[x.channel],
      별점: x.rating ?? undefined,
      몇번째방문: x.visitCount ?? undefined,
      키워드: x.tags?.length ? x.tags : undefined,
      원게시물: x.postCaption ? x.postCaption.slice(0, 200) : undefined,
      손님글: x.body.slice(0, 800),
    })),
  });
}

export const REPLY_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      i: { type: 'integer' },
      drafts: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: DRAFTS_PER_ITEM },
    },
    required: ['i', 'drafts'],
  },
};

/** 채널 길이에 맞추기: 머리말 · 따옴표를 벗기고 max 를 넘으면 문장 끝에서 자른다. min 보다 짧으면 null */
export function fitReply(text: string, ch: InboxChannel, banned: string[] = []): string | null {
  const lim = CHANNELS[ch].reply ?? { min: 1, max: 500 };
  let s = text.trim();
  s = s.replace(/^(답글|초안|reply)\s*\d*\s*[:：]\s*/i, '');
  s = s.replace(/^["“'‘「『]+|["”'’」』]+$/g, '').trim();
  s = s.replace(/\n{3,}/g, '\n\n');
  s = stripBanned(s, banned);
  if (s.length > lim.max) {
    const cut = s.slice(0, lim.max);
    const end = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('!'), cut.lastIndexOf('?'), cut.lastIndexOf('요'));
    s = (end > lim.max * 0.5 ? cut.slice(0, end + 1) : cut).trim();
  }
  return s.length >= lim.min ? s : null;
}

/** 배치 응답 → i 별 초안 (채널 길이에 맞춘 것만, 중복 제거, 최대 3개) */
export function parseDraftBatch(
  text: string,
  items: { i: number; channel: InboxChannel }[],
  banned: string[] = [],
): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const v = extractJson(text);
  const arr: unknown[] = Array.isArray(v)
    ? v
    : Array.isArray((v as { items?: unknown[] })?.items)
      ? (v as { items: unknown[] }).items
      : [];
  const chOf = new Map(items.map((x) => [x.i, x.channel]));
  for (const raw of arr) {
    const o = (raw ?? {}) as { i?: unknown; drafts?: unknown };
    const i = Number(o.i);
    const ch = chOf.get(i);
    if (!ch || !Array.isArray(o.drafts)) continue;
    const ds = [
      ...new Set(
        o.drafts
          .map((d) => (typeof d === 'string' ? fitReply(d, ch, banned) : null))
          .filter((d): d is string => !!d),
      ),
    ].slice(0, DRAFTS_PER_ITEM);
    if (ds.length) out.set(i, ds);
  }
  return out;
}
