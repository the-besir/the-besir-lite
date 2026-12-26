'use client';

/** 운영자 콘솔 API (docs/API.md '운영자') */
import { compressImage, compressedName } from '@lite/ui';
import type { AdminConnection, AdminPosVendor, AdminOwner, AdminSummary, AiUsageRow, Connection, JobRow, Payment, PlanKey, PostTemplate, Store, SubscriptionStatus, ToneTemplate, Worker } from '@lite/shared';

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
  resetSubscription(id: string): Promise<OwnerDetail>;
  workers(): Promise<Worker[]>;
  issueWorker(v: { name: string; kind: 'browser' | 'ai' }): Promise<{ worker: Worker; key: string }>;
  revokeWorker(id: string): Promise<void>;
  connections(q: { status?: string; channel?: string }): Promise<AdminConnection[]>;
  moveConnection(id: string, workerId: string): Promise<void>;
  jobs(q: { state?: string; kind?: string }): Promise<JobRow[]>;
  retryJob(id: string): Promise<void>;
  /** POS 신청 · 연동 (처음 보는 POS 는 맥미니가 연동 코드를 자동으로 만든다) */
  posVendors(): Promise<AdminPosVendor[]>;
  buildPosVendor(key: string): Promise<AdminPosVendor[]>;
  updatePosVendor(key: string, v: { name?: string; status?: 'ready' | 'failed'; note?: string }): Promise<AdminPosVendor[]>;
  aiUsage(days: number): Promise<AiUsageRow[]>;
  payments(status?: string): Promise<Payment[]>;
  toneTemplates(): Promise<ToneTemplate[]>;
  saveToneTemplate(id: string | null, v: ToneTemplateInput): Promise<ToneTemplate>;
  deleteToneTemplate(id: string): Promise<void>;
  postTemplates(): Promise<PostTemplate[]>;
  savePostTemplate(id: string | null, v: PostTemplateInput): Promise<PostTemplate>;
  deletePostTemplate(id: string): Promise<void>;
  /** 틀 PNG 같은 파일 올리기 (서버 저장소) */
  upload(file: File): Promise<{ url: string; kind: 'image' | 'video' }>;
}

export type ToneTemplateInput = Omit<ToneTemplate, 'id'>;
export type PostTemplateInput = Omit<PostTemplate, 'id'>;

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api${path}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  await check(r);
  return r.status === 204 ? (undefined as T) : ((await r.json()) as T);
}

async function check(r: Response) {
  if (r.status === 401 || r.status === 403) location.href = '/login';
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { message?: string | string[] } | null;
    const m = Array.isArray(j?.message) ? j.message[0] : j?.message;
    throw new Error(m ?? '요청에 실패했어요');
  }
}

/** 파일 올리기 (multipart). call() 은 JSON 으로만 보내서 따로 */
async function sendFile<T>(path: string, file: File): Promise<T> {
  const fd = new FormData();
  fd.append('file', file);
  const r = await fetch(`/api${path}`, { method: 'POST', body: fd, cache: 'no-store' });
  await check(r);
  return (await r.json()) as T;
}

const qs = (o: Record<string, string | number | undefined>) =>
  '?' + Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== 'all').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

const server: AdminApi = {
  summary: () => call('GET', '/admin/summary'),
  owners: (q) => call('GET', `/admin/owners${qs(q)}`),
  owner: (id) => call('GET', `/admin/owners/${id}`),
  resetSubscription: (id) => call('POST', `/admin/owners/${id}/reset-subscription`),
  workers: () => call('GET', '/admin/workers'),
  issueWorker: (v) => call('POST', '/admin/workers', v),
  revokeWorker: (id) => call('DELETE', `/admin/workers/${id}`),
  connections: (q) => call('GET', `/admin/connections${qs(q)}`),
  moveConnection: (id, workerId) => call('POST', `/admin/connections/${id}/move`, { workerId }),
  jobs: (q) => call('GET', `/admin/jobs${qs(q)}`),
  retryJob: (id) => call('POST', `/admin/jobs/${id}/retry`),
  posVendors: () => call('GET', '/admin/pos-vendors'),
  buildPosVendor: (key) => call('POST', `/admin/pos-vendors/${key}/build`),
  updatePosVendor: (key, v) => call('PATCH', `/admin/pos-vendors/${key}`, v),
  aiUsage: (days) => call('GET', `/admin/ai-usage${qs({ days })}`),
  payments: (status) => call('GET', `/admin/payments${qs({ status })}`),
  toneTemplates: () => call('GET', '/admin/templates/tone'),
  saveToneTemplate: (id, v) => (id ? call('PATCH', `/admin/templates/tone/${id}`, v) : call('POST', '/admin/templates/tone', v)),
  deleteToneTemplate: (id) => call('DELETE', `/admin/templates/tone/${id}`),
  postTemplates: () => call('GET', '/admin/templates/post'),
  savePostTemplate: (id, v) => (id ? call('PATCH', `/admin/templates/post/${id}`, v) : call('POST', '/admin/templates/post', v)),
  deletePostTemplate: (id) => call('DELETE', `/admin/templates/post/${id}`),
  // 사진은 올리기 전에 줄인다 (비용). 영상은 서버가 올린 뒤 압축한다
  upload: async (file) => {
    const c = await compressImage(file);
    return sendFile('/files', c === file ? file : new File([c], compressedName(file.name, c), { type: c.type }));
  },
};

export const api: AdminApi = server;
