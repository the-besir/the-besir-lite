import { INDUSTRY_LABEL, type Industry, type ToneSettings } from '@lite/shared';

const STYLE: Record<ToneSettings['style'], string> = {
  friendly: '친근하고 다정한 말투',
  polite: '정중하고 단정한 말투',
  cheerful: '밝고 활기찬 말투',
  calm: '차분하고 담백한 말투',
};

export const industryName = (i: string) => INDUSTRY_LABEL[i as Industry] ?? '음식점';

/** 매장 말투 설정 → 지시문 줄 */
export function toneLines(t: ToneSettings): string[] {
  return [
    `- 말투: ${STYLE[t.style]}. 한국어 존댓말.`,
    t.emoji ? '- 이모지는 0~2개.' : '- 이모지를 쓰지 않는다.',
    t.signature ? `- 답글 끝에 서명 문구를 붙인다: "${t.signature}"` : '',
    t.bannedWords.length ? `- 이 낱말은 절대 쓰지 않는다: ${t.bannedWords.join(', ')}` : '',
    t.samples.length
      ? `- 사장님이 직접 쓴 답글 예시(말투만 참고, 문장을 베끼지 않는다):\n${t.samples.map((s) => `  · ${s.slice(0, 200)}`).join('\n')}`
      : '',
  ].filter(Boolean);
}

/** 금지어가 들어간 문장 지우기 (AI 가 어겼을 때) */
export function stripBanned(s: string, banned: string[]): string {
  let out = s;
  for (const w of banned) if (w) out = out.split(w).join('');
  return out.replace(/\s{2,}/g, ' ').trim();
}
