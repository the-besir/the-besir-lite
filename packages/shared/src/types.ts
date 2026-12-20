/**
 * server ↔ app · admin API 규격 (응답 모양). 경로는 docs/API.md.
 * 날짜는 모두 ISO 문자열.
 */
import type { ChannelKey, InboxChannel } from './channels';
import type { PlanKey } from './plans';

/* ───────── 사장님 ───────── */

export type Role = 'OWNER' | 'OPERATOR';

export interface Me {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  avatarUrl?: string | null;
  subscription: Subscription;
}

export type Industry = 'korean' | 'cafe' | 'bar' | 'bakery' | 'chicken' | 'pizza' | 'japanese' | 'chinese' | 'western' | 'snack' | 'etc';

export const INDUSTRY_LABEL: Record<Industry, string> = {
  korean: '한식', cafe: '카페 · 디저트', bar: '주점 · 호프', bakery: '베이커리', chicken: '치킨',
  pizza: '피자', japanese: '일식', chinese: '중식', western: '양식', snack: '분식', etc: '기타',
};

export interface ToneSettings {
  /** 말투 예시 (사장님이 직접 쓴 답글) */
  samples: string[];
  /** 말투 고르기 */
  style: 'friendly' | 'polite' | 'cheerful' | 'calm';
  emoji: boolean;
  signature: string;
  bannedWords: string[];
  autoReply: { enabled: boolean; minRating: number; at: string /** HH:mm */ };
}

export interface Store {
  id: string;
  name: string;
  industry: Industry;
  address: string;
  placeId: string | null;
  tone: ToneSettings;
  createdAt: string;
}

/* ───────── 연결 ───────── */

export type ConnectionStatus =
  | 'none' // 연결 안 함
  | 'connecting' // 맥미니가 로그인 중
  | 'challenge' // 추가 인증 기다림 (앱에서 답해야 함)
  | 'connected'
  | 'needs_login' // 세션 풀림 · 비번 바뀜
  | 'error';

export type ChallengeType = 'approve' | 'code' | 'captcha';

export interface Challenge {
  type: ChallengeType;
  /** 캡차 그림 (data URL) */
  image?: string | null;
  message: string;
  expiresAt: string;
}

export interface Connection {
  id: string;
  storeId: string;
  channel: ChannelKey;
  status: ConnectionStatus;
  /** 가린 아이디 (ab***) 또는 @handle */
  account: string | null;
  lastSyncAt: string | null;
  error: string | null;
  challenge: Challenge | null;
}

/* ───────── 수신함 (리뷰 · 댓글) ───────── */

export type Sentiment = 'pos' | 'neg' | 'mix' | 'neu';

export const SENTIMENT_LABEL: Record<Sentiment, string> = { pos: '긍정', neg: '부정', mix: '아쉬움', neu: '중립' };

export type ReplyStatus =
  | 'none' // 답 안 함
  | 'drafting' // AI 초안 만드는 중
  | 'ready' // 초안 있음
  | 'queued' // 등록 대기 (맥미니 · API)
  | 'posted'
  | 'failed';

export interface InboxItem {
  id: string;
  storeId: string;
  channel: InboxChannel;
  kind: 'review' | 'comment';
  author: string | null;
  rating: number | null;
  body: string;
  /** 사진 리뷰 썸네일 */
  photos: string[];
  /** 방문 키워드 · 주문 메뉴 */
  tags: string[];
  visitCount: number | null;
  writtenAt: string;
  /** 댓글이면 원 게시물 */
  post?: { caption: string; thumb: string | null; url: string | null } | null;
  ai: {
    sentiment: Sentiment | null;
    topics: string[];
    note: string | null;
  };
  drafts: string[];
  reply: { status: ReplyStatus; body: string | null; at: string | null; error: string | null; auto: boolean };
  url: string | null;
}

export interface InboxQuery {
  status?: 'todo' | 'done' | 'all';
  channel?: InboxChannel | 'all';
  sentiment?: Sentiment | 'all';
  q?: string;
}

export interface InboxCounts {
  todo: number;
  neg: number;
  byChannel: Partial<Record<InboxChannel, number>>;
}

/* ───────── 게시물 ───────── */

export type PostChannel = 'ig' | 'reel' | 'story' | 'th';

export const POST_CHANNEL_LABEL: Record<PostChannel, string> = { ig: '피드', reel: '릴스', story: '스토리', th: '스레드' };

export type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'done' | 'partial' | 'failed' | 'canceled';

export interface PostTarget {
  channel: PostChannel;
  caption: string;
  status: 'pending' | 'done' | 'failed' | 'skipped';
  url: string | null;
  error: string | null;
}

export interface Post {
  id: string;
  storeId: string;
  memo: string;
  caption: string;
  hashtags: string[];
  media: { url: string; kind: 'image' | 'video' }[];
  channels: PostChannel[];
  scheduledAt: string | null;
  status: PostStatus;
  targets: PostTarget[];
  stats: { likes: number; comments: number; reach: number } | null;
  createdAt: string;
}

export interface CaptionDraft {
  title: string;
  caption: string;
  hashtags: string[];
}

/* ───────── AI 작업 (사람이 기다리는 일) ───────── */

export type AiJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'deferred';

export interface AiJobState<T = unknown> {
  id: string;
  status: AiJobStatus;
  result: T | null;
  error: string | null;
  /** 대기열 앞에 남은 일 */
  ahead: number;
}

/* ───────── 홈 · 분석 ───────── */

export interface HomeSummary {
  storeId: string;
  todo: number;
  todoNeg: number;
  rating: { value: number | null; delta7d: number | null };
  reviews7d: number;
  reviewsDelta: number;
  followers: { value: number | null; delta7d: number | null };
  /** 3차 */
  salesYesterday: { value: number; vsLastWeek: number } | null;
  tasks: HomeTask[];
  highlights: { praise: string[]; complaints: string[] };
  week: { date: string; reviews: number; rating: number | null }[];
}

export interface HomeTask {
  id: string;
  kind: 'reply_neg' | 'reply' | 'post' | 'connect' | 'challenge' | 'billing';
  title: string;
  detail: string;
  href: string;
}

export interface Analytics {
  storeId: string;
  days: number;
  sentiment: Record<Sentiment, number>;
  topics: { topic: string; pos: number; neg: number }[];
  ratingTrend: { date: string; rating: number | null; reviews: number }[];
  followerTrend: { date: string; ig: number | null; th: number | null }[];
  summary: { praise: string[]; complaints: string[]; todo: string[]; updatedAt: string | null };
  replyRate: number;
  avgReplyHours: number | null;
  reports: { id: string; week: string; title: string }[];
}

/* ───────── 구독 · 결제 ───────── */

export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'free';

export interface Subscription {
  plan: PlanKey;
  status: SubscriptionStatus;
  cycle: 'monthly' | 'yearly';
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  usage: { aiReplies: number; aiPosts: number; stores: number };
  card: { brand: string; last4: string } | null;
}

export interface Payment {
  id: string;
  userId: string;
  amount: number;
  plan: PlanKey;
  status: 'paid' | 'failed' | 'refunded';
  paidAt: string;
  receiptUrl: string | null;
}

/* ───────── 운영자 (admin) ───────── */

export interface AdminSummary {
  owners: number;
  stores: number;
  paying: number;
  trialing: number;
  mrr: number;
  churn30d: number;
  signups: { date: string; count: number }[];
  mrrTrend: { date: string; mrr: number }[];
  today: { collected: number; replied: number; posted: number; aiJobs: number; failedJobs: number };
  queue: { browser: number; ai: number; oldestMin: number };
}

export interface AdminOwner {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  plan: PlanKey;
  status: SubscriptionStatus;
  stores: number;
  connections: Partial<Record<ChannelKey, ConnectionStatus>>;
  createdAt: string;
  lastActiveAt: string | null;
  mrr: number;
}

export interface Worker {
  id: string;
  name: string;
  kind: 'browser' | 'ai';
  online: boolean;
  lastSeenAt: string | null;
  version: string;
  running: number;
  concurrency: number;
  accounts: number;
  disk: { usedGb: number; totalGb: number } | null;
  /** ai 작업자: 구독 계정 */
  subscription: { label: string; limitedUntil: string | null; jobs24h: number } | null;
  jobs24h: number;
  failed24h: number;
}

export type JobState = 'queued' | 'leased' | 'done' | 'failed' | 'challenge';

export interface JobRow {
  id: string;
  kind: string;
  storeName: string | null;
  workerName: string | null;
  state: JobState;
  attempts: number;
  error: string | null;
  screenshot: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface AiUsageRow {
  date: string;
  kind: string;
  jobs: number;
  inputTokens: number;
  outputTokens: number;
  avgSec: number;
}

export interface AdminConnection {
  id: string;
  ownerId: string;
  ownerName: string;
  storeName: string;
  channel: ChannelKey;
  status: ConnectionStatus;
  account: string | null;
  /** 브라우저 채널: 세션을 가진 맥미니 */
  workerId: string | null;
  workerName: string | null;
  lastSyncAt: string | null;
  error: string | null;
}
