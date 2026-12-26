/**
 * 인스타 · 스레드 댓글 자동 답글 규칙 (안성깍두기 sns-rules 이식). DB 없이 테스트하기 쉽게 여기만.
 * 매장이 켜 둔 경우에만, 댓글이 달린 뒤 50 ~ 60분 사이(댓글마다 다르게, 같은 댓글은 늘 같은 시각)에 단다.
 */

export const COMMENT_AUTO_MIN = 50 * 60_000;
export const COMMENT_AUTO_SPAN = 10 * 60_000;
/** 이보다 오래 늦은 댓글은 자동으로 달지 않는다 (서버가 멈췄다 켜져도 몰아서 달지 않게) */
export const COMMENT_AUTO_LATE = 3 * 3600_000;

/** 댓글 id 로 정한 자동 답글 시각 (ms) */
export function commentAutoAt(id: string, writtenAt: Date) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return writtenAt.getTime() + COMMENT_AUTO_MIN + Math.round((h / 0xffffffff) * COMMENT_AUTO_SPAN);
}

/** 지금 달 차례인지: 정한 시각이 지났고, 3시간 넘게 늦지 않았고, 켠 뒤에 달린 댓글 */
export function commentAutoDue(id: string, writtenAt: Date, now: number, since: string | null) {
  if (!since || writtenAt.getTime() < Date.parse(since)) return false;
  const at = commentAutoAt(id, writtenAt);
  return at <= now && now - at <= COMMENT_AUTO_LATE;
}

/** 모르는 사실을 묻는 댓글(영업시간 · 가격 · 예약 · 주차 …)은 AI 가 지어내지 않게 사장님이 직접 */
export function asksFact(text: string) {
  const t = text.replace(/\s+/g, '');
  if (!/[?？]|(나요|까요|가요|인가|있어요|되나|되요|돼요|어디예요|얼마예요)$/.test(t)) return false;
  return /(언제|몇시|영업|오픈|마감|휴무|쉬는|가격|얼마|메뉴|포장|배달|예약|주차|위치|어디|단체|룸|웨이팅|재고|사이즈|할인|쿠폰|이벤트)/.test(t);
}
