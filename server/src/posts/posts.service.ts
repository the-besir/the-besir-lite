import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { MAX_HASHTAGS, hashtagCount, type PostChannel, type PostMediaInput, type TemplateRatio } from '@lite/shared';
import type { Post, PostMedia, PostStatus, PostTarget } from '@prisma/client';
import { AiQueue } from '../ai/ai-queue.service';
import type { AuthUser } from '../auth/auth.types';
import { StoreAccess } from '../auth/store-access';
import { aiPostsLeft } from '../billing/limits';
import { AccountService } from '../core/account.service';
import { MediaCompressor } from '../files/media-compress';
import { StorageService } from '../files/storage.service';
import { MetaPurge } from '../core/meta-purge.service';
import { MetaClient, type PubMedia } from '../meta/meta.client';
import { SnsService } from '../meta/sns.service';
import { PrismaService } from '../prisma/prisma.service';
import { isRatio } from '../templates/templates';
import { toPost } from '../views/views';
import { VideoRenderer } from './video-render';

const CHS: PostChannel[] = ['ig', 'reel', 'story', 'th'];
type Full = Post & { media: PostMedia[]; targets: PostTarget[] };
const INC = { media: true, targets: true } as const;

/** 채널별 본문: 캡션 + 해시태그 (스토리는 글 없음, 스레드는 500자) */
/** 해시태그 정리: # 빼고, 겹치는 것 빼고, 5개까지 */
export const cleanHashtags = (L: string[]) => [...new Set(L.map((h) => h.replace(/^#+/, '').replace(/\s+/g, '').trim()).filter(Boolean))].slice(0, MAX_HASHTAGS);
/** 인스타(피드 · 릴스) 글의 해시태그가 5개를 넘으면 막는다 */
export function assertHashtags(channels: PostChannel[], caption: string, hashtags: string[]) {
  if (!channels.some((c) => c === 'ig' || c === 'reel')) return;
  const n = hashtagCount(captionFor('ig', caption, hashtags));
  if (n > MAX_HASHTAGS) throw new BadRequestException(`해시태그가 ${n}개예요. 인스타는 ${MAX_HASHTAGS}개까지만 받아요. 글 속 해시태그를 빼 주세요.`);
}
export function captionFor(ch: PostChannel, caption: string, hashtags: string[]) {
  if (ch === 'story') return '';
  const tags = hashtags.map((h) => `#${h.replace(/^#+/, '')}`).join(' ');
  const full = tags ? `${caption.trim()}\n\n${tags}` : caption.trim();
  return ch === 'th' ? full.slice(0, 500) : full.slice(0, 2200);
}

export type MediaIn = string | PostMediaInput;

/** 게시글 파일 → PostMedia 줄. 틀(overlayUrl)이 붙은 영상은 올리기 전에 서버가 입힌다(pending) */
export function mediaRows(L: MediaIn[] = []) {
  const out: { url: string; kind: 'image' | 'video'; order: number; sourceUrl: string | null; overlayUrl: string | null; ratio: string | null; renderStatus: string }[] = [];
  for (const m of L.slice(0, 10)) {
    const o: PostMediaInput = typeof m === 'string' ? { url: m } : m;
    if (!o || typeof o.url !== 'string' || !/^https?:\/\//.test(o.url)) throw new BadRequestException('사진 · 영상 주소가 올바르지 않아요.');
    const kind: 'image' | 'video' = o.kind === 'video' || o.kind === 'image' ? o.kind : isVideo(o.url) ? 'video' : 'image';
    const pending = kind === 'video' && typeof o.overlayUrl === 'string' && !!o.overlayUrl && isRatio(o.ratio);
    out.push({
      url: o.url,
      kind,
      order: out.length,
      sourceUrl: typeof o.sourceUrl === 'string' ? o.sourceUrl : null,
      overlayUrl: pending ? o.overlayUrl! : null,
      ratio: isRatio(o.ratio) ? o.ratio : null,
      renderStatus: pending ? 'pending' : 'done',
    });
  }
  return out;
}

/** 고른 채널이 다 올라가야 '게시됨'. 연결이 안 돼 건너뛴 채널(skipped)도 못 올린 것으로 본다 (다시 올리기 대상) */
export function aggregateStatus(targets: { status: string }[]): PostStatus {
  const done = targets.filter((t) => t.status === 'done').length;
  if (done && done === targets.length) return 'done';
  if (done) return 'partial';
  return 'failed';
}

@Injectable()
export class PostsService {
  private readonly logger = new Logger(PostsService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccess,
    private readonly account: AccountService,
    private readonly ai: AiQueue,
    private readonly meta: MetaClient,
    private readonly sns: SnsService,
    private readonly video: VideoRenderer,
    private readonly compressor: MediaCompressor,
    private readonly storage: StorageService,
    private readonly purge: MetaPurge,
  ) {}

  /** AI 게시글 3안 (사람이 기다림) */
  async captions(u: AuthUser, storeId: string, d: { memo: string; media: string[]; channels: PostChannel[] }) {
    const store = await this.access.store(u, storeId);
    const plan = await this.account.plan(store.ownerId);
    if (!plan.sns) throw new ForbiddenException('AI 게시글은 요금제를 결제하면 쓸 수 있어요.');
    const left = aiPostsLeft(plan, (await this.account.usage(store.ownerId)).aiPosts);
    if (left === 0) throw new ForbiddenException(`이번 달 AI 게시글 ${plan.aiPosts}개를 다 썼어요.`);
    const j = await this.ai.enqueue('ai.post-write', { storeId, memo: d.memo, media: d.media, channels: d.channels }, { storeId, userId: u.id });
    return this.ai.state(j);
  }

  async list(u: AuthUser, storeId: string, status?: string) {
    await this.access.store(u, storeId);
    const L = await this.prisma.post.findMany({
      where: { storeId, ...(status && status !== 'all' ? { status: status as PostStatus } : {}) },
      include: INC,
      orderBy: [{ scheduledAt: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    return L.map(toPost);
  }

  async create(
    u: AuthUser,
    storeId: string,
    d: {
      memo?: string;
      caption: string;
      hashtags?: string[];
      media?: MediaIn[];
      channels: PostChannel[];
      scheduledAt?: string | null;
      templateId?: string | null;
      templateTexts?: Record<string, string> | null;
    },
  ) {
    const store = await this.access.store(u, storeId);
    const plan = await this.account.plan(store.ownerId);
    if (!plan.sns) throw new ForbiddenException('인스타 · 스레드는 요금제를 결제하면 쓸 수 있어요.');
    const channels = [...new Set(d.channels)].filter((c) => CHS.includes(c));
    if (!channels.length) throw new BadRequestException('올릴 곳을 골라 주세요.');
    const at = d.scheduledAt ? new Date(d.scheduledAt) : null;
    if (at && !Number.isFinite(at.getTime())) throw new BadRequestException('예약 시각이 올바르지 않아요.');
    const hashtags = cleanHashtags(d.hashtags ?? []);
    assertHashtags(channels, d.caption, hashtags);
    const media = mediaRows(d.media);
    const p = await this.prisma.post.create({
      data: {
        storeId,
        memo: d.memo ?? '',
        caption: d.caption,
        hashtags,
        channels,
        scheduledAt: at,
        templateId: d.templateId ?? null,
        templateTexts: d.templateTexts ?? undefined,
        status: at && at.getTime() > Date.now() ? 'scheduled' : 'publishing',
        media: { create: media },
        targets: { create: channels.map((ch) => ({ channel: ch, caption: captionFor(ch, d.caption, hashtags) })) },
      },
      include: INC,
    });
    if (p.status === 'publishing') void this.publish(p.id).catch((e: Error) => this.logger.warn(e.message));
    return toPost(p);
  }

  /** 예약 바꾸기 (예약 · 초안일 때만) */
  async update(
    u: AuthUser,
    id: string,
    d: { memo?: string; caption?: string; hashtags?: string[]; channels?: PostChannel[]; scheduledAt?: string | null; media?: MediaIn[] },
  ) {
    const { post } = await this.access.post(u, id);
    if (!['draft', 'scheduled'].includes(post.status)) throw new BadRequestException('이미 올렸거나 올리는 중이에요.');
    const caption = d.caption ?? post.caption;
    const hashtags = d.hashtags ? cleanHashtags(d.hashtags) : post.hashtags;
    const channels = d.channels ? [...new Set(d.channels)].filter((c) => CHS.includes(c)) : (post.channels as PostChannel[]);
    const at = d.scheduledAt === undefined ? post.scheduledAt : d.scheduledAt ? new Date(d.scheduledAt) : null;
    assertHashtags(channels, caption, hashtags);
    await this.prisma.$transaction([
      ...(d.media
        ? [
            this.prisma.postMedia.deleteMany({ where: { postId: id } }),
            this.prisma.postMedia.createMany({
              data: mediaRows(d.media).map((m) => ({ ...m, postId: id })),
            }),
          ]
        : []),
      this.prisma.postTarget.deleteMany({ where: { postId: id } }),
      this.prisma.postTarget.createMany({
        data: channels.map((ch) => ({ postId: id, channel: ch, caption: captionFor(ch, caption, hashtags) })),
      }),
      this.prisma.post.update({
        where: { id },
        data: {
          memo: d.memo,
          caption,
          hashtags,
          channels,
          scheduledAt: at,
          status: at && at.getTime() > Date.now() ? 'scheduled' : 'publishing',
        },
      }),
    ]);
    const p = await this.prisma.post.findUniqueOrThrow({ where: { id }, include: INC });
    if (p.status === 'publishing') void this.publish(p.id).catch((e: Error) => this.logger.warn(e.message));
    return toPost(p);
  }

  /** 예약 · 초안은 취소, 실패 · 취소된 게시물은 지운다 (사진 · 영상 파일도 저장소에서) */
  async cancel(u: AuthUser, id: string) {
    const { post } = await this.access.post(u, id);
    if (['failed', 'canceled'].includes(post.status)) return this.remove(id);
    if (!['draft', 'scheduled'].includes(post.status)) throw new BadRequestException('이미 올렸거나 올리는 중이에요.');
    const p = await this.prisma.post.update({ where: { id }, data: { status: 'canceled' }, include: INC });
    return toPost(p);
  }

  private async remove(id: string) {
    if (this.running.has(id)) throw new BadRequestException('지금 올리는 중이에요.');
    const media = await this.prisma.postMedia.findMany({ where: { postId: id } });
    await this.prisma.post.delete({ where: { id } });
    // 다른 게시물이 같은 파일을 쓰지 않을 때만 지운다
    await this.purge.removeFiles(media.flatMap((m) => [m.url, m.sourceUrl, m.overlayUrl]));
    return { deleted: true };
  }

  /** 실패 · 일부 실패한 게시물 다시 올리기: 실패 · 건너뛴(연결 안 됨) 채널만 다시, 이미 올라간 채널은 그대로 */
  async retry(u: AuthUser, id: string) {
    const { post } = await this.access.post(u, id);
    if (!['failed', 'partial'].includes(post.status)) throw new BadRequestException('실패한 게시물만 다시 올릴 수 있어요.');
    if (this.running.has(id)) throw new BadRequestException('지금 올리는 중이에요.');
    await this.prisma.$transaction([
      this.prisma.postTarget.updateMany({
        where: { postId: id, status: { in: ['failed', 'skipped'] } },
        data: { status: 'pending', error: null },
      }),
      // 영상 입히기가 실패했던 것도 다시 (틀이 있는 영상만)
      this.prisma.postMedia.updateMany({
        where: { postId: id, renderStatus: 'failed', overlayUrl: { not: null } },
        data: { renderStatus: 'pending', renderError: null },
      }),
      this.prisma.post.update({ where: { id }, data: { status: 'publishing' } }),
    ]);
    const p = await this.prisma.post.findUniqueOrThrow({ where: { id }, include: INC });
    void this.publish(p.id).catch((e: Error) => this.logger.warn(e.message));
    return toPost(p);
  }

  /** 예약 시각이 된 게시물 올리기 (루틴, 1분마다) */
  async publishDue() {
    const L = await this.prisma.post.findMany({
      where: { status: 'scheduled', scheduledAt: { lte: new Date() } },
      select: { id: true },
      take: 20,
    });
    for (const p of L) {
      const n = await this.prisma.post.updateMany({ where: { id: p.id, status: 'scheduled' }, data: { status: 'publishing' } });
      if (n.count) await this.publish(p.id).catch((e: Error) => this.logger.warn(e.message));
    }
    // 서버가 올리다 멈춘 것 (10분 넘게 publishing)
    const stuck = await this.prisma.post.findMany({
      where: { status: 'publishing', updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
      select: { id: true },
      take: 10,
    });
    for (const p of stuck) await this.publish(p.id).catch((e: Error) => this.logger.warn(e.message));
    return { due: L.length, stuck: stuck.length };
  }

  /** 채널마다 올린다. 연결 안 된 채널은 건너뛴다(skipped) */
  async publish(id: string) {
    if (this.running.has(id)) return;
    this.running.add(id);
    try {
      const p = (await this.prisma.post.findUnique({ where: { id }, include: INC })) as Full | null;
      if (!p || p.status !== 'publishing') return;
      // 심사 계정 매장: 바깥에 올리지 않고 바로 게시됨으로
      if (await this.account.isReviewStore(p.storeId)) {
        await this.prisma.postTarget.updateMany({ where: { postId: id, status: 'pending' }, data: { status: 'done', error: null, doneAt: new Date() } });
        await this.prisma.post.update({ where: { id }, data: { status: 'done', publishedAt: new Date() } });
        return;
      }
      // 올린 뒤 서버가 압축 중인 파일이면 끝날 때까지 (압축본을 올린다)
      await this.compressor.wait(p.media.flatMap((m) => [m.url, m.sourceUrl ?? '']).filter(Boolean));
      if (!(await this.renderPending(p))) return;
      const media: PubMedia[] = [...p.media].sort((a, b) => a.order - b.order).map((m) => ({ url: m.url, video: m.kind === 'video' }));
      // 인스타 피드용 사진: 비율(4:5 ~ 1.91:1) · JPEG 로 맞춘 사본 (필요할 때 한 번만 만든다)
      let feedMedia: PubMedia[] | null = null;
      const igFeedMedia = async () =>
        (feedMedia ??= await Promise.all(
          media.map(async (m) => {
            if (m.video) return m;
            try {
              return { ...m, url: await this.video.igImage(m.url) };
            } catch (e) {
              this.logger.warn(`인스타 사진 맞추기 실패 ${id}: ${(e as Error).message}`);
              return m;
            }
          }),
        ));
      const ig = await this.sns.connectionFor(p.storeId, 'ig');
      const th = await this.sns.connectionFor(p.storeId, 'th');
      for (const t of p.targets.filter((t) => t.status === 'pending')) {
        const ch = t.channel as PostChannel;
        const conn = ch === 'th' ? th : ig;
        const o = this.sns.oauthOf(conn);
        if (!o) {
          await this.prisma.postTarget.update({
            where: { id: t.id },
            data: { status: 'skipped', error: `${ch === 'th' ? '스레드' : '인스타'}가 연결되지 않았어요.` },
          });
          continue;
        }
        try {
          const r =
            ch === 'th'
              ? await this.meta.publishThreads(o, media, t.caption)
              : ch === 'ig'
                ? await this.meta.publishInstagram(o, 'feed', await igFeedMedia(), t.caption)
                : await this.meta.publishInstagram(o, ch === 'reel' ? 'reel' : 'story', media, t.caption);
          await this.prisma.postTarget.update({
            where: { id: t.id },
            data: { status: 'done', url: r.url, externalId: r.id, error: null, doneAt: new Date() },
          });
        } catch (e) {
          await this.prisma.postTarget.update({
            where: { id: t.id },
            data: { status: 'failed', error: (e as Error).message.slice(0, 300) },
          });
        }
      }
      const targets = await this.prisma.postTarget.findMany({ where: { postId: id } });
      const status = aggregateStatus(targets);
      await this.prisma.post.update({
        where: { id },
        data: { status, publishedAt: status === 'failed' ? null : new Date() },
      });
    } finally {
      this.running.delete(id);
    }
  }

  /** 템플릿을 입힐 영상이 있으면 먼저 만든다. 실패하면 게시글을 실패로 두고 false */
  private async renderPending(p: Full): Promise<boolean> {
    for (const m of p.media.filter((x) => x.renderStatus === 'pending')) {
      try {
        const url = await this.video.render({ source: m.url, overlay: m.overlayUrl!, ratio: m.ratio as TemplateRatio });
        await this.prisma.postMedia.update({
          where: { id: m.id },
          data: { url, sourceUrl: m.sourceUrl ?? m.url, renderStatus: 'done', renderError: null },
        });
        m.url = url;
        m.renderStatus = 'done';
      } catch (e) {
        const msg = (e as Error).message.slice(0, 300);
        this.logger.warn(`영상 입히기 실패 ${p.id}: ${msg}`);
        await this.prisma.postMedia.update({ where: { id: m.id }, data: { renderStatus: 'failed', renderError: msg } });
        await this.prisma.postTarget.updateMany({
          where: { postId: p.id, status: 'pending' },
          data: { status: 'failed', error: `영상에 템플릿을 입히지 못했어요. ${msg}` },
        });
        await this.prisma.post.update({ where: { id: p.id }, data: { status: 'failed' } });
        return false;
      }
    }
    return true;
  }
}

const isVideo = (url: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(url);
