import type {
  Challenge,
  ChannelKey,
  Connection as ConnView,
  InboxChannel,
  InboxItem as ItemView,
  Industry,
  Post as PostView,
  PostChannel,
  PostTarget as TargetView,
  Sentiment,
  Store as StoreView,
  ToneSettings,
} from '@lite/shared';
import { INDUSTRY_LABEL, MAX_HASHTAGS } from '@lite/shared';
import type { Connection, InboxItem, Post, PostMedia, PostTarget, Store } from '@prisma/client';

/** DB 행 → @lite/shared 응답 모양 */

export const DEFAULT_TONE: ToneSettings = {
  samples: [],
  style: 'friendly',
  emoji: true,
  signature: '',
  bannedWords: [],
  templateId: null,
  autoReply: { enabled: true, minRating: 4, at: 'now' },
  commentAutoReply: { enabled: false, since: null },
  deliveryAutoReply: { enabled: false, since: null },
};

const STYLES = ['friendly', 'polite', 'cheerful', 'calm'] as const;

/** 저장된 말투 JSON → 빠진 칸은 기본값 */
export function toneOf(v: unknown): ToneSettings {
  const o = (v ?? {}) as Partial<ToneSettings>;
  const ar = (o.autoReply ?? {}) as Partial<ToneSettings['autoReply']>;
  const car = (o.commentAutoReply ?? {}) as Partial<ToneSettings['commentAutoReply']>;
  const dar = (o.deliveryAutoReply ?? {}) as Partial<NonNullable<ToneSettings['deliveryAutoReply']>>;
  const strs = (x: unknown, n: number) =>
    (Array.isArray(x) ? x : []).map((s) => String(s).trim()).filter(Boolean).slice(0, n);
  return {
    templateId: typeof o.templateId === 'string' && o.templateId ? o.templateId : null,
    samples: strs(o.samples, 5),
    style: STYLES.includes(o.style as (typeof STYLES)[number]) ? o.style! : 'friendly',
    emoji: o.emoji ?? true,
    signature: typeof o.signature === 'string' ? o.signature.slice(0, 60) : '',
    bannedWords: strs(o.bannedWords, 30),
    postTags: [...new Set(strs(o.postTags, 20).map((t) => t.replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean))].slice(0, MAX_HASHTAGS),
    autoReply: {
      // 네이버 리뷰 자동 답글은 기본으로 켠다 (사장님이 끌 수 있다)
      enabled: ar.enabled ?? true,
      minRating: Math.min(5, Math.max(1, Number(ar.minRating) || 4)),
      at: ar.at === 'now' || (typeof ar.at === 'string' && /^\d{2}:\d{2}$/.test(ar.at)) ? ar.at : 'now',
    },
    // 인스타 · 스레드 댓글 자동 답글은 기본 꺼짐 (사장님이 켜야 동작)
    commentAutoReply: {
      enabled: car.enabled === true,
      since: typeof car.since === 'string' && Number.isFinite(Date.parse(car.since)) ? car.since : null,
    },
    // 배달앱 리뷰 자동 답글은 기본 꺼짐 (사장님 가게 화면에 쓰는 일이라 사장님이 켜야 동작)
    deliveryAutoReply: {
      enabled: dar.enabled === true,
      since: typeof dar.since === 'string' && Number.isFinite(Date.parse(dar.since)) ? dar.since : null,
    },
  };
}

export const isIndustry = (v: string): v is Industry => v in INDUSTRY_LABEL;

export function toStore(s: Store): StoreView {
  return {
    id: s.id,
    name: s.name,
    industry: isIndustry(s.industry) ? s.industry : 'etc',
    address: s.address,
    placeId: s.placeId,
    tone: toneOf(s.tone),
    createdAt: s.createdAt.toISOString(),
  };
}

export function toConnection(c: Connection): ConnView {
  const ch = c.challenge as Challenge | null;
  return {
    id: c.id,
    storeId: c.storeId,
    channel: c.channel as ChannelKey,
    status: c.status,
    account: c.account,
    lastSyncAt: c.lastSyncAt?.toISOString() ?? null,
    error: c.error,
    challenge:
      c.status === 'challenge' && ch
        ? { type: ch.type, image: ch.image ?? null, message: ch.message, expiresAt: ch.expiresAt }
        : null,
    pos: c.channel === 'pos' ? { vendor: c.posVendor, vendorName: null, siteUrl: c.siteUrl } : null,
  };
}

/** 연결이 아직 없는 채널 */
export function emptyConnection(storeId: string, channel: ChannelKey): ConnView {
  return {
    id: '',
    storeId,
    channel,
    status: 'none',
    account: null,
    lastSyncAt: null,
    error: null,
    challenge: null,
  };
}

const SENTS = ['pos', 'neg', 'mix', 'neu'];

export function toItem(i: InboxItem): ItemView {
  return {
    id: i.id,
    storeId: i.storeId,
    channel: i.channel as InboxChannel,
    kind: i.kind === 'comment' ? 'comment' : 'review',
    author: i.author,
    rating: i.rating,
    body: i.body,
    photos: i.photos,
    tags: i.tags,
    visitCount: i.visitCount,
    writtenAt: i.writtenAt.toISOString(),
    post:
      i.kind === 'comment'
        ? { caption: i.postCaption ?? '', thumb: i.postThumb, url: i.postUrl }
        : null,
    ai: {
      sentiment: SENTS.includes(i.aiSentiment ?? '') ? (i.aiSentiment as Sentiment) : null,
      topics: i.aiTopics,
      note: i.aiNote,
    },
    drafts: i.drafts,
    reply: {
      status: i.replyStatus,
      body: i.replyBody,
      at: i.replyAt?.toISOString() ?? null,
      error: i.replyError,
      auto: i.replyAuto,
    },
    url: i.url,
  };
}

export function toPost(p: Post & { media: PostMedia[]; targets: PostTarget[] }): PostView {
  const st = p.stats as { likes?: number; comments?: number; reach?: number } | null;
  return {
    id: p.id,
    storeId: p.storeId,
    memo: p.memo,
    caption: p.caption,
    hashtags: p.hashtags,
    media: [...p.media]
      .sort((a, b) => a.order - b.order)
      .map((m) => ({
        url: m.url,
        kind: m.kind === 'video' ? 'video' : 'image',
        sourceUrl: m.sourceUrl,
        render: m.renderStatus === 'pending' || m.renderStatus === 'failed' ? m.renderStatus : 'done',
      })),
    templateId: p.templateId,
    channels: p.channels as PostChannel[],
    scheduledAt: p.scheduledAt?.toISOString() ?? null,
    status: p.status,
    targets: p.targets.map(
      (t): TargetView => ({
        channel: t.channel as PostChannel,
        caption: t.caption,
        status: (['pending', 'done', 'failed', 'skipped'].includes(t.status)
          ? t.status
          : 'pending') as TargetView['status'],
        url: t.url,
        error: t.error,
      }),
    ),
    stats: st ? { likes: st.likes ?? 0, comments: st.comments ?? 0, reach: st.reach ?? 0 } : null,
    createdAt: p.createdAt.toISOString(),
  };
}
