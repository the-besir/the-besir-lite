/**
 * server ↔ app · admin API 규격 (응답 모양). 경로는 docs/API.md.
 * 날짜는 모두 ISO 문자열.
 */
import type { AutoReplyChannel, ChannelKey, InboxChannel } from './channels';
import type { PlanKey } from './plans';

/* ───────── 사장님 ───────── */

export type Role = 'OWNER' | 'OPERATOR';

/** 사장님 로그인 수단 */
export type LoginProvider = 'kakao' | 'naver' | 'apple';

export interface Me {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  avatarUrl?: string | null;
  phone: string | null;
  gender: Gender | null;
  ageRange: AgeRange | null;
  /** 이 사람에 묶인 로그인 수단 (연락처가 같으면 카카오 · 네이버가 한 사람으로 묶인다) */
  logins: LoginProvider[];
  /** 이름 · 성별 · 연령대 · 연락처를 다 받았는지 (아니면 가입 정보 화면부터) */
  profileComplete: boolean;
  /** 필수 약관(이용약관 · 개인정보 수집 및 이용 · 제3자 제공)에 모두 동의했는지 (아니면 가입 정보 화면에서 받는다) */
  termsAgreed: boolean;
  subscription: Subscription;
  /** 처음 시작 튜토리얼 (카드 → 네이버 → 인스타 → 스레드). done 전에는 홈의 안내만 쓸 수 있다 */
  setup: SetupState;
}

/** 튜토리얼 한 단계의 채널 상태: 매장들 중 가장 앞선 상태 (connected > challenge · needs_login > connecting > none) */
export type SetupChannel = 'none' | 'connecting' | 'action' | 'connected';

export interface SetupState {
  /** 정기결제 카드(나이스페이먼츠)를 등록했는지 */
  card: boolean;
  naver: SetupChannel;
  ig: SetupChannel;
  th: SetupChannel;
  /** 네 단계를 다 마쳤는지 (운영자 · 심사 계정은 늘 true) */
  done: boolean;
}

export type Gender = 'M' | 'F';
export const GENDER_LABEL: Record<Gender, string> = { M: '남성', F: '여성' };

/** 연령대 (네이버 '20-29' · 카카오 '20~29' 를 이 모양으로 맞춘다) */
export const AGE_RANGES = ['10-19', '20-29', '30-39', '40-49', '50-59', '60-69', '70-'] as const;
export type AgeRange = (typeof AGE_RANGES)[number];
export const AGE_LABEL: Record<AgeRange, string> = {
  '10-19': '10대', '20-29': '20대', '30-39': '30대', '40-49': '40대', '50-59': '50대', '60-69': '60대', '70-': '70대 이상',
};

/** 가입 정보 입력 (소셜 로그인에서 못 받은 것) */
export interface ProfileInput {
  name: string;
  gender: Gender;
  ageRange: AgeRange;
  phone: string;
  /** 필수 약관 · 만 14세 이상에 동의 (아직 동의 기록이 없을 때 꼭) */
  agreeTerms?: boolean;
  /** 마케팅 정보 수신 (선택) */
  marketing?: boolean;
}

export type Industry = 'korean' | 'cafe' | 'bar' | 'bakery' | 'chicken' | 'pizza' | 'japanese' | 'chinese' | 'western' | 'snack' | 'etc';

export const INDUSTRY_LABEL: Record<Industry, string> = {
  korean: '한식', cafe: '카페 · 디저트', bar: '주점 · 호프', bakery: '베이커리', chicken: '치킨',
  pizza: '피자', japanese: '일식', chinese: '중식', western: '양식', snack: '분식', etc: '기타',
};

export interface ToneSettings {
  /** 고른 말투 템플릿 (운영자가 등록한 것). 없으면 style 로 */
  templateId?: string | null;
  /** 말투 예시 (사장님이 직접 쓴 답글) */
  samples: string[];
  /** 말투 고르기 */
  style: 'friendly' | 'polite' | 'cheerful' | 'calm';
  emoji: boolean;
  signature: string;
  bannedWords: string[];
  /**
   * 자동 답글 공통. minRating: 리뷰 대상 (5 = 5점만, 4 = 4점 이상, 1 = 별점 상관없이 좋은 리뷰).
   * commentTarget: 댓글 대상 (all = 질문 뺀 모든 댓글, pos = 좋은 댓글만). at 은 예전 네이버 시각 설정(2026-12-30 부터 안 씀)
   */
  autoReply: { enabled: boolean; minRating: number; at: string; commentTarget: CommentTarget };
  /** 인스타 · 스레드 댓글 자동 답글 (예전 값, autoReplies.ig · th 에서 채운다). 가져오고 10분 뒤 첫 확인에 단다 */
  commentAutoReply: { enabled: boolean; since: string | null };
  /**
   * 연결마다 자동 답글 켜기 (2026-12-30). 네이버는 원래 '좋은 리뷰 자동 답글'(기본 켜짐), 인스타 · 스레드는 '댓글 자동 답글',
   * 배달앱은 기본 꺼짐. since 는 켠 시각(서버가 정한다): 그 뒤에 쓰인 리뷰 · 댓글에만 단다 (null 이면 제한 없음).
   * autoReply.enabled · commentAutoReply 는 예전 값과 맞춰 서버가 여기서 다시 채운다
   */
  autoReplies: Record<AutoReplyChannel, ChannelAutoReply>;
  /** 게시글 해시태그 (# 없이, 5개까지). 게시글 만들기에서 넣고 빼면 바로 저장되고 새 게시글에 그대로 들어간다 */
  postTags?: string[];
}

export type CommentTarget = 'all' | 'pos';

export interface ChannelAutoReply {
  enabled: boolean;
  since: string | null;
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
  | 'error'
  | 'pending'; // POS: 처음 보는 POS 라 연동 코드를 만드는 중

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
  /** POS 연결만: 종류 · 접속 사이트 */
  pos?: { vendor: string | null; vendorName: string | null; siteUrl: string | null } | null;
}

/* ───────── POS 종류 ───────── */

/** 연동 코드가 있는 POS (앱 연결 화면의 고르기) */
export interface PosVendorOption {
  key: string;
  name: string;
  loginUrl: string | null;
}

export type PosVendorStatus = 'requested' | 'building' | 'ready' | 'failed';

/** 운영자 콘솔 'POS 신청': POS 종류 + 그 POS 로 연결하려는 매장들 */
export interface AdminPosVendor {
  key: string;
  name: string;
  hosts: string[];
  loginUrl: string | null;
  status: PosVendorStatus;
  note: string | null;
  commit: string | null;
  builtAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** 마지막 자동 개발 작업 */
  job: { id: string; state: string; attempts: number; error: string | null; startedAt: string | null; finishedAt: string | null } | null;
  requests: {
    connectionId: string;
    storeName: string;
    ownerId: string;
    ownerName: string;
    siteUrl: string | null;
    account: string | null;
    status: ConnectionStatus;
    createdAt: string;
  }[];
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
  /** 리뷰함(네이버 리뷰) · 댓글함(인스타 · 스레드 댓글) */
  kind?: 'review' | 'comment' | 'all';
  channel?: InboxChannel | 'all';
  sentiment?: Sentiment | 'all';
  q?: string;
}

export interface InboxCounts {
  todo: number;
  neg: number;
  /** 답 안 한 리뷰 · 댓글 수 */
  byKind: { review: number; comment: number };
  byChannel: Partial<Record<InboxChannel, number>>;
}

/* ───────── 게시물 ───────── */

export type PostChannel = 'ig' | 'reel' | 'story' | 'th';

export const POST_CHANNEL_LABEL: Record<PostChannel, string> = { ig: '피드', reel: '릴스', story: '스토리', th: '스레드' };
/** 인스타는 게시물 하나에 해시태그를 5개까지만 받는다 */
export const MAX_HASHTAGS = 5;
/** 글 안 해시태그 개수 (띄어쓰기 뒤 # 만) */
export const hashtagCount = (s: string) => (String(s ?? '').match(/(^|\s)#[^\s#]+/g) ?? []).length;

export type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'done' | 'partial' | 'failed' | 'canceled';

export interface PostTarget {
  channel: PostChannel;
  caption: string;
  status: 'pending' | 'done' | 'failed' | 'skipped';
  url: string | null;
  error: string | null;
}

export interface PostMediaItem {
  url: string;
  kind: 'image' | 'video';
  /** 템플릿을 입히기 전 원본 */
  sourceUrl?: string | null;
  /** 영상 입히기 상태 */
  render?: 'done' | 'pending' | 'failed';
}

export interface Post {
  id: string;
  storeId: string;
  memo: string;
  caption: string;
  hashtags: string[];
  media: PostMediaItem[];
  templateId: string | null;
  channels: PostChannel[];
  scheduledAt: string | null;
  status: PostStatus;
  targets: PostTarget[];
  stats: { likes: number; comments: number; reach: number } | null;
  createdAt: string;
}

/** 게시글 만들기: 사진은 앱에서 템플릿을 입혀 올린 결과, 영상은 원본 + 틀 PNG(서버가 입힌다) */
export interface PostMediaInput {
  url: string;
  kind?: 'image' | 'video';
  sourceUrl?: string | null;
  overlayUrl?: string | null;
  ratio?: TemplateRatio | null;
}

/* ───────── 템플릿 (운영자가 등록) ───────── */

export interface ToneTemplate {
  id: string;
  name: string;
  description: string;
  /** AI 에게 주는 말투 지침 */
  guide: string;
  samples: string[];
  emoji: boolean;
  active: boolean;
  order: number;
}

export type TemplateRatio = '1:1' | '4:5' | '9:16';
export const TEMPLATE_RATIOS: Record<TemplateRatio, { w: number; h: number; label: string }> = {
  '1:1': { w: 1080, h: 1080, label: '정사각 1:1 (피드)' },
  '4:5': { w: 1080, h: 1350, label: '세로 4:5 (피드)' },
  '9:16': { w: 1080, h: 1920, label: '세로 9:16 (릴스 · 스토리)' },
};

/** 글자 자리. 위치 · 크기는 캔버스 너비 · 높이에 대한 비율(0~1) */
export interface TemplateSlot {
  /** storeName 은 매장 이름이 자동으로 들어간다 */
  key: string;
  label: string;
  /** 기본 글 (사장님이 바꿀 수 있다) */
  placeholder: string;
  x: number;
  y: number;
  w: number;
  /** 글자 크기 (캔버스 너비 대비) */
  size: number;
  color: string;
  align: 'left' | 'center' | 'right';
  weight: 400 | 700 | 900;
  /** 글 뒤 띠 색 (없으면 그림자만) */
  background?: string | null;
  maxLength: number;
}

export interface PostTemplate {
  id: string;
  name: string;
  description: string;
  ratio: TemplateRatio;
  frameUrl: string | null;
  slots: TemplateSlot[];
  kinds: ('image' | 'video')[];
  active: boolean;
  order: number;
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

/* ───────── 매출 (배달앱 · 포스) ───────── */

/** 금액은 원. fee · deliveryCost · settle 은 정산이 나온 주문만 (요기요 · 배달특급은 정산을 주지 않아 0) */
export interface SalesSum {
  orders: number;
  amount: number;
  fee: number;
  deliveryCost: number;
  settle: number;
  cancelled: number;
}
export interface SalesDay extends SalesSum {
  channel: ChannelKey;
  /** YYYY-MM-DD (한국 날짜) */
  date: string;
}
/** GET /stores/:id/sales?from&to */
export interface SalesRange {
  from: string;
  to: string;
  channels: (SalesSum & { channel: ChannelKey; label: string })[];
  total: SalesSum;
  days: SalesDay[];
  /** 많이 팔린 메뉴. 원본 API 에는 아직 없다 (SalesOrder.items 에서 묶어야 한다) */
  menus: { name: string; qty: number; amount: number }[];
  sync: { channel: ChannelKey; lastAt: string | null }[];
}
/** GET /stores/:id/sales/orders */
export interface SalesOrder {
  id: string;
  channel: ChannelKey;
  orderedAt: string;
  items: { name: string; qty: number }[];
  payAmount: number;
  /** hall 은 포스에서 온 홀 주문 */
  service: 'delivery' | 'takeout' | 'hall';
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
  /** 실패가 아닌 알림 (예: '리뷰가 없습니다') */
  note: string | null;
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
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** 같은 일을 종량 API 로 했다면 낼 돈 ($). 구독이라 실제로 낸 돈은 아니다 */
  apiUsd: number;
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

/* ───────── 매출 대시보드 (배달앱 주문으로 계산, GET /stores/:id/sales/insights) ───────── */

export interface SalesPeriod {
  amount: number;
  orders: number;
}

export interface SalesInsight {
  tone: 'good' | 'bad' | 'info';
  /** 어떤 이야기인지 (아이콘 고르기) */
  kind: 'month' | 'weekday' | 'hour' | 'fee' | 'menu' | 'cancel' | 'avg' | 'settle' | 'today';
  text: string;
}

export interface SalesInsights {
  /** 매출을 가져오는 배달앱 연결 (연결됨 · 로그인 필요 등 상태 포함) */
  sync: { channel: ChannelKey; status: string; done: boolean; backfilledTo: string; lastAt: string | null }[];
  hasData: boolean;
  /** 오늘 지금까지 · 지난주 같은 요일 같은 시각까지 */
  today: SalesPeriod & { date: string; lastWeek: SalesPeriod };
  /** 이번 달 1일 ~ 오늘 · 지난달 같은 기간 */
  month: SalesPeriod & { from: string; to: string; prev: SalesPeriod };
  /** 최근 30일 (어제까지) · 그 전 30일 */
  last30: SalesPeriod & { from: string; to: string; prev: SalesPeriod; avgOrder: number | null; prevAvgOrder: number | null };
  /** 최근 30일 날짜별 (오늘 포함, 채널별 금액) */
  days: { date: string; amount: number; orders: number; byChannel: Partial<Record<ChannelKey, number>> }[];
  /** 최근 30일 배달앱별. feeRate: 정산 나온 주문 기준 (수수료 + 배달비) ÷ 결제 금액 */
  channels: { channel: ChannelKey; label: string; amount: number; orders: number; fee: number; deliveryCost: number; settle: number; feeRate: number | null }[];
  /** 최근 8주 요일별 하루 평균 (0 = 일요일) */
  weekdays: { dow: number; avg: number; days: number }[];
  /** 최근 4주 시간대별 (한국 시각 0 ~ 23시) */
  hours: { hour: number; orders: number; amount: number }[];
  /** 최근 30일 많이 팔린 메뉴 */
  menus: { name: string; qty: number; amount: number }[];
  /** 최근 30일 배달 · 포장 · 매장 금액 */
  service: { delivery: number; takeout: number; eatin: number };
  /** 최근 30일 취소 */
  cancel: { count: number; amount: number; rate: number };
  /** 오늘 이후 입금 예정 (정산 나온 주문) */
  settle: { total: number; next: { date: string; amount: number } | null };
  insights: SalesInsight[];
}
