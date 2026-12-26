import type { JobState, SubscriptionStatus } from '@lite/shared';

export const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
/** 1,234만 처럼 짧게 */
export const wonShort = (n: number) => (n >= 1e8 ? `${(n / 1e8).toFixed(1)}억` : n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString('ko-KR')}만` : n.toLocaleString('ko-KR'));
export const day = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
export const dateTime = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export const SUB_STATUS: Record<SubscriptionStatus, { label: string; tone: 'ok' | 'brand' | 'bad' | 'neutral' | 'warn' }> = {
  active: { label: '결제 중', tone: 'ok' },
  trialing: { label: '체험', tone: 'brand' },
  past_due: { label: '결제 실패', tone: 'bad' },
  canceled: { label: '해지', tone: 'neutral' },
  free: { label: '무료', tone: 'neutral' },
};

export const JOB_STATE: Record<JobState, { label: string; tone: 'ok' | 'brand' | 'bad' | 'neutral' | 'warn' | 'info' }> = {
  queued: { label: '대기', tone: 'neutral' },
  leased: { label: '진행 중', tone: 'info' },
  done: { label: '완료', tone: 'ok' },
  failed: { label: '실패', tone: 'bad' },
  challenge: { label: '인증 대기', tone: 'warn' },
};

export const JOB_KIND: Record<string, string> = {
  'naver.reviews': '네이버 리뷰 가져오기',
  'naver.review-reply': '네이버 답글 올리기',
  'naver.place-stats': '네이버 통계',
  'naver.login': '네이버 로그인',
  'ai.reply-draft': '답글 초안',
  'ai.review-label': '리뷰 분석',
  'ai.post-write': '게시글 쓰기',
  'ai.store-summary': '매장 요약',
  'ai.weekly-report': '주간 리포트',
  'ai.weekly': '주간 리포트',
  'ai.summary': '요약',
  'ai.reply-redo': '답글 다시 쓰기',
  'ai.trial': '첫 둘러보기',
  'naver.public-reviews': '네이버 공개 리뷰',
  'meta.refresh': '인스타 · 스레드 토큰 갱신',
  'pos.login': 'POS 로그인',
  'pos.sales': 'POS 매출',
  'pos.build': 'POS 연동 자동 개발',
};

/** 앞으로 남은 시간: '38분' · '2시간' */
export const left = (iso: string) => {
  const m = Math.max(0, Math.ceil((+new Date(iso) - Date.now()) / 60_000));
  return m >= 60 ? `${Math.round(m / 60)}시간` : `${m}분`;
};

export const CONN_STATUS: Record<import('@lite/shared').ConnectionStatus, { label: string; tone: 'ok' | 'bad' | 'neutral' | 'warn' | 'info' }> = {
  connected: { label: '연결됨', tone: 'ok' },
  connecting: { label: '연결 중', tone: 'info' },
  challenge: { label: '인증 대기', tone: 'warn' },
  needs_login: { label: '다시 로그인', tone: 'bad' },
  error: { label: '오류', tone: 'bad' },
  none: { label: '안 함', tone: 'neutral' },
  pending: { label: 'POS 연동 준비 중', tone: 'info' },
};
