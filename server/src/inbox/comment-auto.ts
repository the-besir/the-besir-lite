import { AUTO_REPLY_TIMING } from '@lite/shared';

/**
 * 자동 답글 시각 (2026-12-30 모든 채널 같게): 리뷰 · 댓글을 가져오고 10분이 지난 뒤 첫 확인(10분마다)에 등록 대기로 바꾼다.
 * 수집이 1시간마다라 리뷰 · 댓글이 쓰이고 대략 1시간 ~ 1시간 20분 뒤에 달린다.
 */
export const AUTO_REPLY_DELAY = AUTO_REPLY_TIMING.replyAfterMin * 60_000;
/** 가져오고 이보다 오래 지난 댓글은 자동으로 달지 않는다 (서버가 멈췄다 켜져도 몰아서 달지 않게) */
export const COMMENT_AUTO_LATE = AUTO_REPLY_TIMING.commentLateHours * 3600_000;

/** 댓글 자동 답글 차례인지: 켠 뒤에 달렸고, 가져오고 10분이 지났고, 3시간 넘게 늦지 않은 것 */
export function commentAutoDue(collectedAt: Date, writtenAt: Date, now: number, since: string | null) {
  if (!since || writtenAt.getTime() < Date.parse(since)) return false;
  const wait = now - collectedAt.getTime();
  return wait >= AUTO_REPLY_DELAY && wait - AUTO_REPLY_DELAY <= COMMENT_AUTO_LATE;
}

/** 모르는 사실을 묻는 댓글(영업시간 · 가격 · 예약 · 주차 …)은 AI 가 지어내지 않게 사장님이 직접 */
export function asksFact(text: string) {
  const t = text.replace(/\s+/g, '');
  if (!/[?？]|(나요|까요|가요|인가|있어요|되나|되요|돼요|어디예요|얼마예요)$/.test(t)) return false;
  return /(언제|몇시|영업|오픈|마감|휴무|쉬는|가격|얼마|메뉴|포장|배달|예약|주차|위치|어디|단체|룸|웨이팅|재고|사이즈|할인|쿠폰|이벤트)/.test(
    t,
  );
}

/**
 * 질문 댓글인지: 자동 답글에서 빼고 사람이 직접 답한다 (2026-12-27 결정).
 * 물음표, 묻는 말끝(~나요 · ~까요 · ~가요 · ~습니까 · ~냐 …), 의문사(언제 · 어디 · 얼마 · 몇 · 어떻게 …)로 끝나는 말이면 질문으로 본다.
 * 헷갈리면 질문 쪽으로 (자동으로 안 달 뿐, 수신함에는 그대로 남는다)
 */
export function isQuestion(text: string) {
  if (/[?？]/.test(text)) return true;
  const t = text.replace(/\s+/g, '').replace(/[.,~!…ㅎㅋㅠㅜ^;:)\]}>♡♥❤️🙏😊😍🥰👍]+$/gu, '');
  if (
    /(나요|까요|가요|인가|ㄹ까|을까|를까|습니까|ㅂ니까|읍니까|나여|까여|가여|냐|냥|죠|쥬|지요|래요|대요|되나|하나|있나|없나|맞나)$/.test(
      t,
    )
  )
    return true;
  return (
    /(언제|어디|얼마|몇|어떻게|어떤|어떡|무슨|뭐|뭔|뭘|왜|누구|가능|되는지|하는지|있는지)/.test(t) &&
    /(요|여|야|지|까|데|임|음|나|냐|함)$/.test(t)
  );
}
