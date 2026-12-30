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
import { AUTO_REPLY_CHANNELS, INDUSTRY_LABEL, MAX_HASHTAGS, hasDeliveryReviews, type AutoReplyChannel, type ChannelAutoReply } from '@lite/shared';
import type { Connection, InboxItem, Post, PostMedia, PostTarget, Store } from '@prisma/client';

/** DB 행 → @lite/shared 응답 모양 */

export const DEFAULT_TONE: ToneSettings = {
  samples: [],
  style: 'friendly',
  emoji: true,
  signature: '',
  bannedWords: [],
  templateId: null,
  autoReply: { enabled: true, minRating: 4, at: 'now', commentTarget: 'all' },
  commentAutoReply: { enabled: false, since: null },
  autoReplies: {
    naver: { enabled: true, since: null },
    ig: { enabled: false, since: null },
    th: { enabled: false, since: null },
    bm: { enabled: false, since: null },
    cpe: { enabled: false, since: null },
    ygy: { enabled: false, since: null },
    bdtg: { enabled: false, since: null },
  },
};

const isoOrNull = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

/**
 * 연결마다 자동 답글. 새 칸(autoReplies)이 없으면 예전 값에서: 네이버 = autoReply.enabled(기본 켜짐),
 * 인스타 · 스레드 = commentAutoReply, 배달앱 = deliveryAutoReply(잠깐 있던 공용 스위치, 기본 꺼짐)
 */
export function autoRepliesOf(o: Record<string, unknown>): Record<AutoReplyChannel, ChannelAutoReply> {
  const map = (o.autoReplies ?? {}) as Partial<Record<string, Partial<ChannelAutoReply>>>;
  const ar = (o.autoReply ?? {}) as { enabled?: boolean };
  const car = (o.commentAutoReply ?? {}) as Partial<ChannelAutoReply>;
  const dar = (o.deliveryAutoReply ?? {}) as Partial<ChannelAutoReply>;
  const legacy = (ch: AutoReplyChannel): ChannelAutoReply =>
    ch === 'naver'
      ? { enabled: ar.enabled ?? true, since: null }
      : ch === 'ig' || ch === 'th'
        ? { enabled: car.enabled === true, since: isoOrNull(car.since) }
        : hasDeliveryReviews(ch)
          ? { enabled: dar.enabled === true, since: isoOrNull(dar.since) }
          : { enabled: false, since: null };
  return Object.fromEntries(
    AUTO_REPLY_CHANNELS.map((ch) => {
      const v = map[ch];
      return [ch, v && typeof v === 'object' ? { enabled: v.enabled === true, since: isoOrNull(v.since) } : legacy(ch)];
    }),
  ) as Record<AutoReplyChannel, ChannelAutoReply>;
}

const STYLES = ['friendly', 'polite', 'cheerful', 'calm'] as const;

/** 저장된 말투 JSON → 빠진 칸은 기본값 */
export function toneOf(v: unknown): ToneSettings {
  const o = (v ?? {}) as Partial<ToneSettings>;
  const ar = (o.autoReply ?? {}) as Partial<ToneSettings['autoReply']>;
  const ars = autoRepliesOf(o as Record<string, unknown>);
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
      // 네이버 리뷰 자동 답글은 기본으로 켠다 (사장님이 끌 수 있다). enabled 는 autoReplies.naver 와 같은 값
      enabled: ars.naver.enabled,
      // 리뷰 대상: 5 · 4 · 1(별점 상관없이 좋은 리뷰)
      minRating: [5, 4, 1].includes(Number(ar.minRating)) ? Number(ar.minRating) : 4,
      at: 'now',
      // 댓글 대상: 질문 뺀 모든 댓글(기본) 또는 좋은 댓글만
      commentTarget: ar.commentTarget === 'pos' ? 'pos' : 'all',
    },
    // 인스타 · 스레드 댓글 자동 답글 (예전 값): 둘 중 하나라도 켜면 켜짐, since 는 먼저 켠 쪽
    commentAutoReply: {
      enabled: ars.ig.enabled || ars.th.enabled,
      since: [ars.ig, ars.th].filter((x) => x.enabled && x.since).map((x) => x.since!).sort()[0] ?? null,
    },
    autoReplies: ars,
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
