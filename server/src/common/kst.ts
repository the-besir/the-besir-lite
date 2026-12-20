const KST = 9 * 3600_000;

/** 한국 시간 기준 날짜 'YYYY-MM-DD' */
export function kstDate(d = new Date()): string {
  return new Date(d.getTime() + KST).toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' → DB @db.Date 비교용 Date */
export const dbDate = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** 한국 시간 그날 0시 (UTC Date) */
export const kstDayStart = (ymd: string) =>
  new Date(Date.parse(`${ymd}T00:00:00.000Z`) - KST);

/** 한국 시간 이번 달 1일 0시 */
export function kstMonthStart(d = new Date()): Date {
  return kstDayStart(kstDate(d).slice(0, 7) + '-01');
}

/** n 일 전 ~ 오늘 날짜 목록 (오래된 것 먼저) */
export function lastDays(n: number, now = new Date()): string[] {
  return Array.from({ length: n }, (_, i) =>
    kstDate(new Date(now.getTime() - (n - 1 - i) * 86_400_000)),
  );
}

/** 그 주 월요일 'YYYY-MM-DD' (한국 시간) */
export function kstMonday(d = new Date()): string {
  const k = new Date(d.getTime() + KST);
  const dow = (k.getUTCDay() + 6) % 7;
  return new Date(k.getTime() - dow * 86_400_000).toISOString().slice(0, 10);
}

/** 한국 시간 'HH:mm' */
export function kstHm(d = new Date()): string {
  return new Date(d.getTime() + KST).toISOString().slice(11, 16);
}

export function addMonths(d: Date, n: number): Date {
  const x = new Date(d);
  const day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + n);
  const last = new Date(
    Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0),
  ).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return x;
}
