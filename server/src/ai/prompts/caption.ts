import { MAX_HASHTAGS, type CaptionDraft, type PostChannel, type ToneSettings } from '@lite/shared';
import { extractJson, strs } from './json';
import { industryName } from './tone';

/** AI 게시글: 사진 + 한 줄 메모 → 캡션 · 해시태그 3안 */

const STYLE: Record<ToneSettings['style'], string> = {
  friendly: '친근한',
  polite: '정중한',
  cheerful: '밝고 활기찬',
  calm: '차분한',
};

export function captionInstructions(s: { name: string; industry: string; tone: ToneSettings; address: string }) {
  return [
    `너는 ${industryName(s.industry)} 매장 "${s.name}"의 SNS 담당자다. 사장님 메모와 사진으로 인스타그램 · 스레드에 올릴 글을 쓴다.`,
    `- 말투: ${STYLE[s.tone.style]} 존댓말. ${s.tone.emoji ? '이모지는 문단마다 0~2개.' : '이모지 없이.'}`,
    s.tone.bannedWords.length ? `- 이 낱말은 쓰지 않는다: ${s.tone.bannedWords.join(', ')}` : '',
    '- 사진에 보이는 것과 메모에 있는 것만 말한다. 가격 · 할인 · 이벤트 · 영업시간은 메모에 있을 때만.',
    '- 서로 다른 느낌의 3안: 1) 메뉴 소개 2) 매장 일상 · 이야기 3) 짧고 가벼운 한 줄.',
    '- caption 은 본문만(해시태그 빼고) 300자 이내. 스레드에도 올리므로 첫 문장이 눈에 띄게.',
    `- hashtags 는 # 없이 딱 5개(인스타는 5개까지만 받는다). 동네 · 업종 · 메뉴 위주. 매장 주소: ${s.address || '모름'}.`,
    '- title 은 화면에 보일 안 이름(10자 이내).',
    '응답은 JSON 배열 하나만: [{"title":"","caption":"","hashtags":[]}, ...] 3개.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function captionInput(memo: string, channels: PostChannel[], photoCount: number) {
  return JSON.stringify({
    메모: memo.slice(0, 500),
    올릴곳: channels,
    사진수: photoCount,
    안내: photoCount ? '첨부한 사진을 보고 쓴다.' : '사진 없음.',
  });
}

export const CAPTION_SCHEMA = {
  type: 'array',
  minItems: 1,
  maxItems: 3,
  items: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      caption: { type: 'string' },
      hashtags: { type: 'array', items: { type: 'string' } },
    },
    required: ['title', 'caption', 'hashtags'],
  },
};

export function parseCaptions(text: string): CaptionDraft[] {
  const v = extractJson(text);
  const arr = Array.isArray(v) ? v : Array.isArray((v as { drafts?: unknown[] })?.drafts) ? (v as { drafts: unknown[] }).drafts : [];
  return arr
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      return {
        title: typeof o.title === 'string' ? o.title.trim().slice(0, 30) : '',
        caption: typeof o.caption === 'string' ? o.caption.trim().slice(0, 2000) : '',
        hashtags: [...new Set(strs(o.hashtags, 15, 40).map((h) => h.replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean))].slice(0, MAX_HASHTAGS),
      };
    })
    .filter((d) => d.caption)
    .map((d, i) => ({ ...d, title: d.title || `${i + 1}안` }))
    .slice(0, 3);
}
