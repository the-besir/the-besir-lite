/**
 * 맥미니가 돌려준 리뷰 결과 읽기 (순수 함수). 숫자를 못 읽으면 null 로 둔다(0 으로 바꾸지 않음).
 * naver.reviews · naver.public-reviews · delivery.<ch>.reviews 공통:
 * { reviews: [{ externalId, author, rating, body, writtenAt, visitedAt?, reply?, photos?, tags?, visitCount?, url? }] }
 */
export interface ReviewRow {
  externalId: string;
  author: string | null;
  rating: number | null;
  body: string;
  writtenAt: Date;
  reply: string | null;
  replyAt: Date | null;
  photos: string[];
  tags: string[];
  visitCount: number | null;
  url: string | null;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const date = (v: unknown) => {
  const d = typeof v === 'string' || typeof v === 'number' ? new Date(v) : null;
  return d && Number.isFinite(d.getTime()) ? d : null;
};
const strList = (v: unknown, n: number) =>
  (Array.isArray(v) ? v : []).map((x) => str(x)).filter((x): x is string => !!x).slice(0, n);

export function parseReviews(result: unknown): ReviewRow[] {
  const L = (result as { reviews?: unknown[] } | null)?.reviews;
  if (!Array.isArray(L)) return [];
  const out: ReviewRow[] = [];
  for (const raw of L) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const externalId = str(r.externalId) ?? (typeof r.externalId === 'number' ? String(r.externalId) : null);
    if (!externalId) continue;
    const rating = numOrNull(r.rating);
    const replyObj = r.reply as { body?: unknown; at?: unknown } | string | null | undefined;
    out.push({
      externalId,
      author: str(r.author),
      rating: rating == null ? null : Math.max(0, Math.min(5, Math.round(rating))),
      body: (str(r.body) ?? '').slice(0, 5000),
      writtenAt: date(r.writtenAt) ?? date(r.visitedAt) ?? new Date(),
      reply: typeof replyObj === 'string' ? str(replyObj) : str(replyObj?.body),
      replyAt: typeof replyObj === 'object' && replyObj ? date(replyObj.at) : null,
      photos: strList(r.photos, 10),
      tags: strList(r.tags ?? r.keywords, 10),
      visitCount: numOrNull(r.visitCount),
      url: str(r.url),
    });
  }
  return out;
}

/** naver.place-stats: { visitorReviews, blogReviews, rating } */
export function parsePlaceStats(result: unknown) {
  const r = (result ?? {}) as Record<string, unknown>;
  return {
    visitorReviews: numOrNull(r.visitorReviews),
    blogReviews: numOrNull(r.blogReviews),
    rating: numOrNull(r.rating),
  };
}

/** 같은 연결 · 같은 수집이 이만큼 연달아 최종 실패하면 운영자에게 알린다 */
export const FAIL_STREAK = 3;

/**
 * 방금 끝난 작업을 포함한 최근 결과(최신부터, done · failed)로 알릴 일을 고른다.
 * 실패로 막 FAIL_STREAK 번째가 됐으면 'fail', 성공인데 바로 앞이 FAIL_STREAK 번 연속 실패였으면 'recover'.
 */
export function failStreakAlert(recent: string[]): 'fail' | 'recover' | null {
  const failed = (xs: string[]) => xs.length === FAIL_STREAK && xs.every((s) => s === 'failed');
  if (recent[0] === 'failed') return failed(recent.slice(0, FAIL_STREAK)) && recent[FAIL_STREAK] !== 'failed' ? 'fail' : null;
  if (recent[0] === 'done') return failed(recent.slice(1, FAIL_STREAK + 1)) ? 'recover' : null;
  return null;
}
