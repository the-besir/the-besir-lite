import { INDUSTRY_LABEL, type Industry, type ToneSettings } from '@lite/shared';

const STYLE: Record<ToneSettings['style'], string> = {
  friendly: '친근하고 다정한 말투',
  polite: '정중하고 단정한 말투',
  cheerful: '밝고 활기찬 말투',
  calm: '차분하고 담백한 말투',
};

export const industryName = (i: string) => INDUSTRY_LABEL[i as Industry] ?? '음식점';

/** 운영자가 등록한 말투 템플릿 (매장이 고른 것) */
export interface ToneTpl {
  name: string;
  guide: string;
  samples: string[];
  emoji: boolean;
}

/** 매장 말투 설정 (+ 고른 말투 템플릿) → 지시문 줄. 템플릿이 있으면 말투 · 이모지는 템플릿을 따른다 */
export function toneLines(t: ToneSettings, tpl?: ToneTpl | null): string[] {
  const samples = [...(tpl?.samples ?? []), ...t.samples].slice(0, 6);
  return [
    tpl ? `- 말투 (${tpl.name}): ${tpl.guide.slice(0, 600)} 한국어 존댓말.` : `- 말투: ${STYLE[t.style]}. 한국어 존댓말.`,
    (tpl ? tpl.emoji : t.emoji) ? '- 이모지는 0~2개.' : '- 이모지를 쓰지 않는다.',
    t.signature ? `- 답글 끝에 서명 문구를 붙인다: "${t.signature}"` : '',
    t.bannedWords.length ? `- 이 낱말은 절대 쓰지 않는다: ${t.bannedWords.join(', ')}` : '',
    samples.length
      ? `- 답글 예시(말투만 참고, 문장을 베끼지 않는다):\n${samples.map((s) => `  · ${s.slice(0, 200)}`).join('\n')}`
      : '',
  ].filter(Boolean);
}

/** 금지어가 들어간 문장 지우기 (AI 가 어겼을 때) */
export function stripBanned(s: string, banned: string[]): string {
  let out = s;
  for (const w of banned) if (w) out = out.split(w).join('');
  return out.replace(/\s{2,}/g, ' ').trim();
}
