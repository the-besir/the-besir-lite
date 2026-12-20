'use client';

/**
 * 사장님 앱 API. NEXT_PUBLIC_API_MODE=server 면 /api/* (BFF → server), 아니면 데모 데이터.
 * 경로는 docs/API.md.
 */
import type {
  AiJobState,
  Analytics,
  CaptionDraft,
  ChannelKey,
  Connection,
  HomeSummary,
  InboxCounts,
  InboxItem,
  InboxQuery,
  Industry,
  Me,
  Payment,
  PlanKey,
  Post,
  PostChannel,
  Store,
  Subscription,
} from '@lite/shared';
import { demoApi } from './demo';

export interface PlaceHit {
  placeId: string;
  name: string;
  address: string;
  category: string;
}

export interface NewPost {
  memo: string;
  caption: string;
  hashtags: string[];
  media: { url: string; kind: 'image' | 'video' }[];
  channels: PostChannel[];
  scheduledAt: string | null;
}

export interface Api {
  me(): Promise<Me>;
  stores(): Promise<Store[]>;
  searchPlaces(q: string): Promise<PlaceHit[]>;
  createStore(v: { name: string; industry: Industry; address: string; placeId: string | null }): Promise<Store>;
  updateStore(id: string, v: Partial<Store>): Promise<Store>;
  home(storeId: string): Promise<HomeSummary>;
  analytics(storeId: string, days: number): Promise<Analytics>;
  inbox(storeId: string, q: InboxQuery): Promise<{ items: InboxItem[]; counts: InboxCounts }>;
  reply(itemId: string, body: string): Promise<InboxItem>;
  redraft(itemId: string, hint?: string): Promise<AiJobState>;
  bulkReply(storeId: string, ids: string[]): Promise<{ queued: number }>;
  upload(file: File): Promise<{ url: string; kind: 'image' | 'video' }>;
  captions(storeId: string, v: { memo: string; media: string[]; channels: PostChannel[] }): Promise<AiJobState<CaptionDraft[]>>;
  aiJob<T>(id: string): Promise<AiJobState<T>>;
  posts(storeId: string): Promise<Post[]>;
  createPost(storeId: string, v: NewPost): Promise<Post>;
  deletePost(id: string): Promise<void>;
  connections(storeId: string): Promise<Connection[]>;
  connect(storeId: string, channel: ChannelKey, v: { username: string; password: string }): Promise<Connection>;
  connection(id: string): Promise<Connection>;
  answerChallenge(id: string, answer: string): Promise<Connection>;
  disconnect(id: string): Promise<void>;
  oauthStart(channel: 'ig' | 'th', storeId: string): Promise<{ url: string | null; connection?: Connection }>;
  subscription(): Promise<Subscription>;
  payments(): Promise<Payment[]>;
  changePlan(plan: PlanKey, cycle: 'monthly' | 'yearly'): Promise<Subscription>;
  cancel(): Promise<Subscription>;
  resume(): Promise<Subscription>;
  logout(): Promise<void>;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body instanceof FormData ? undefined : { 'content-type': 'application/json' },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (res.status === 401 && typeof window !== 'undefined' && !location.pathname.startsWith('/login')) {
    location.href = '/login';
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
    const m = Array.isArray(j?.message) ? j.message[0] : j?.message;
    throw new ApiError(res.status, m ?? '잠시 후 다시 시도해 주세요');
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const qs = (o: Record<string, string | number | undefined>) =>
  '?' + Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

const serverApi: Api = {
  me: () => call('GET', '/me'),
  stores: () => call('GET', '/stores'),
  searchPlaces: (q) => call('GET', `/places/search${qs({ q })}`),
  createStore: (v) => call('POST', '/stores', v),
  updateStore: (id, v) => call('PATCH', `/stores/${id}`, v),
  home: (id) => call('GET', `/stores/${id}/home`),
  analytics: (id, days) => call('GET', `/stores/${id}/analytics${qs({ days })}`),
  inbox: (id, q) => call('GET', `/stores/${id}/inbox${qs({ ...q })}`),
  reply: (itemId, body) => call('POST', `/inbox/${itemId}/reply`, { body }),
  redraft: (itemId, hint) => call('POST', `/inbox/${itemId}/redraft`, { hint }),
  bulkReply: (id, ids) => call('POST', `/stores/${id}/inbox/bulk-reply`, { ids }),
  upload: (file) => {
    const f = new FormData();
    f.append('file', file);
    return call('POST', '/files', f);
  },
  captions: (id, v) => call('POST', `/stores/${id}/captions`, v),
  aiJob: (id) => call('GET', `/ai/jobs/${id}`),
  posts: (id) => call('GET', `/stores/${id}/posts`),
  createPost: (id, v) => call('POST', `/stores/${id}/posts`, v),
  deletePost: (id) => call('DELETE', `/posts/${id}`),
  connections: (id) => call('GET', `/stores/${id}/connections`),
  connect: (id, ch, v) => call('POST', `/stores/${id}/connections/${ch}`, v),
  connection: (id) => call('GET', `/connections/${id}`),
  answerChallenge: (id, answer) => call('POST', `/connections/${id}/challenge`, { answer }),
  disconnect: (id) => call('DELETE', `/connections/${id}`),
  oauthStart: async (ch, storeId) => ({ url: `/api/oauth/${ch}/start${qs({ storeId })}` }),
  subscription: () => call('GET', '/subscription'),
  payments: () => call('GET', '/payments'),
  changePlan: (plan, cycle) => call('POST', '/subscription', { plan, cycle }),
  cancel: () => call('POST', '/subscription/cancel'),
  resume: () => call('POST', '/subscription/resume'),
  logout: async () => {
    await fetch('/auth/logout', { method: 'POST' });
  },
};

export const isDemo = process.env.NEXT_PUBLIC_API_MODE !== 'server';

export const api: Api = isDemo ? demoApi : serverApi;

/** 사람이 기다리는 AI 작업: 2초마다 확인, 55초까지 */
export async function waitJob<T>(first: AiJobState<T>, onTick?: (s: AiJobState<T>) => void, maxMs = 55_000): Promise<AiJobState<T>> {
  let s = first;
  const end = Date.now() + maxMs;
  while ((s.status === 'queued' || s.status === 'running') && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 2000));
    s = await api.aiJob<T>(s.id);
    onTick?.(s);
  }
  return s;
}
