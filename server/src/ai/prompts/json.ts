/** AI 응답에서 JSON 하나 꺼내기: 코드 울타리 · 앞뒤 설명이 섞여 와도 첫 [ 또는 { 부터 짝이 맞는 곳까지 */
export function extractJson(text: string): unknown {
  const s = text.replace(/```(?:json)?/gi, '');
  for (let start = 0; start < s.length; start++) {
    const c = s[start];
    if (c !== '[' && c !== '{') continue;
    const end = matchEnd(s, start);
    if (end < 0) continue;
    try {
      return JSON.parse(s.slice(start, end + 1));
    } catch {
      continue;
    }
  }
  return null;
}

function matchEnd(s: string, start: number): number {
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') stack.push(c === '[' ? ']' : '}');
    else if (c === ']' || c === '}') {
      if (stack.pop() !== c) return -1;
      if (!stack.length) return i;
    }
  }
  return -1;
}

export const strs = (v: unknown, n: number, max = 200): string[] =>
  (Array.isArray(v) ? v : [])
    .map((x) => (typeof x === 'string' ? x : x == null ? '' : JSON.stringify(x)).trim())
    .filter(Boolean)
    .map((x) => x.slice(0, max))
    .slice(0, n);
