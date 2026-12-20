/**
 * 맥미니 배정 규칙 (docs/PLAN.md 8.2, 순수 함수 · lease-rules.spec.ts).
 * - 연결(Connection)마다 담당 맥이 정해져 있으면 그 맥만 그 연결의 일을 가져간다.
 * - 아직 담당이 없는 새 연결의 일은 처음 가져간 맥이 맡는다(가져갈 때 배정).
 * - pinWorkerId 가 있는 일(profile.delete)은 그 맥만.
 */
export interface LeaseCandidate {
  connectionId: string | null;
  /** 연결의 담당 맥 */
  connWorkerId: string | null;
  pinWorkerId: string | null;
}

export function canLease(job: LeaseCandidate, workerId: string): boolean {
  if (job.pinWorkerId && job.pinWorkerId !== workerId) return false;
  if (!job.connectionId) return true;
  return !job.connWorkerId || job.connWorkerId === workerId;
}

/** 가져가면서 연결을 이 맥에 배정해야 하는지 */
export function needsAssign(job: LeaseCandidate): boolean {
  return !!job.connectionId && !job.connWorkerId;
}

export interface WorkerLoad {
  id: string;
  kind: string;
  lastSeenAt: Date | null;
  revokedAt: Date | null;
  accounts: number;
}

export const ONLINE_MS = 10 * 60_000;
export const OFFLINE_ALERT_MS = 60 * 60_000;
export const REASSIGN_MS = 6 * 3600_000;

export function isOnline(w: { lastSeenAt: Date | null; revokedAt?: Date | null }, now = Date.now()) {
  return !w.revokedAt && !!w.lastSeenAt && now - w.lastSeenAt.getTime() < ONLINE_MS;
}

/** 6시간 넘게 끊긴 브라우저 맥 */
export function staleWorkers(L: WorkerLoad[], now = Date.now()): WorkerLoad[] {
  return L.filter(
    (w) =>
      w.kind === 'browser' &&
      (!!w.revokedAt || !w.lastSeenAt || now - w.lastSeenAt.getTime() > REASSIGN_MS),
  );
}

/** 계정을 옮겨 받을 맥: 살아 있는 브라우저 맥 중 계정 수가 가장 적은 곳. 없으면 null(아무 맥이나 가져가게) */
export function leastLoaded(L: WorkerLoad[], exclude: string[] = [], now = Date.now()): string | null {
  const ok = L.filter(
    (w) => w.kind === 'browser' && !exclude.includes(w.id) && isOnline(w, now),
  ).sort((a, b) => a.accounts - b.accounts || a.id.localeCompare(b.id));
  return ok[0]?.id ?? null;
}
