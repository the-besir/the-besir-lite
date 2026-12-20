'use client';

/** 운영자 콘솔 API (docs/API.md '운영자'). NEXT_PUBLIC_API_MODE=server 가 아니면 데모 데이터 */
import type { AdminConnection, AdminOwner, AdminSummary, AiUsageRow, Connection, JobRow, Payment, PlanKey, Store, SubscriptionStatus, Worker } from '@lite/shared';
import { demo } from './demo';

export interface OwnerDetail {
  owner: AdminOwner;
  stores: Store[];
  connections: Connection[];
  payments: Payment[];
}

export interface AdminApi {
  summary(): Promise<AdminSummary>;
  owners(q: { q?: string; plan?: PlanKey | 'all'; status?: SubscriptionStatus | 'all' }): Promise<AdminOwner[]>;
  owner(id: string): Promise<OwnerDetail>;
  workers(): Promise<Worker[]>;
  issueWorker(v: { name: string; kind: 'browser' | 'ai' }): Promise<{ worker: Worker; key: string }>;
  revokeWorker(id: string): Promise<void>;
  connections(q: { status?: string; channel?: string }): Promise<AdminConnection[]>;
  moveConnection(id: string, workerId: string): Promise<void>;
  jobs(q: { state?: string; kind?: string }): Promise<JobRow[]>;
  retryJob(id: string): Promise<void>;
  aiUsage(days: number): Promise<AiUsageRow[]>;
  payments(status?: string): Promise<Payment[]>;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api${path}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  if (r.status === 401 || r.status === 403) location.href = '/login';
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new Error(j?.message ?? '요청에 실패했어요');
  }
  return r.status === 204 ? (undefined as T) : ((await r.json()) as T);
}

const qs = (o: Record<string, string | number | undefined>) =>
  '?' + Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== 'all').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

const server: AdminApi = {
  summary: () => call('GET', '/admin/summary'),
  owners: (q) => call('GET', `/admin/owners${qs(q)}`),
  owner: (id) => call('GET', `/admin/owners/${id}`),
  workers: () => call('GET', '/admin/workers'),
  issueWorker: (v) => call('POST', '/admin/workers', v),
  revokeWorker: (id) => call('DELETE', `/admin/workers/${id}`),
  connections: (q) => call('GET', `/admin/connections${qs(q)}`),
  moveConnection: (id, workerId) => call('POST', `/admin/connections/${id}/move`, { workerId }),
  jobs: (q) => call('GET', `/admin/jobs${qs(q)}`),
  retryJob: (id) => call('POST', `/admin/jobs/${id}/retry`),
  aiUsage: (days) => call('GET', `/admin/ai-usage${qs({ days })}`),
  payments: (status) => call('GET', `/admin/payments${qs({ status })}`),
};

export const isDemo = process.env.NEXT_PUBLIC_API_MODE !== 'server';
export const api: AdminApi = isDemo ? demo : server;
