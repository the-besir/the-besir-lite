import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import type { PostChannel } from '@lite/shared';
import type { Post, PostMedia, PostStatus, PostTarget } from '@prisma/client';
import { AiQueue } from '../ai/ai-queue.service';
import type { AuthUser } from '../auth/auth.types';
import { StoreAccess } from '../auth/store-access';
import { aiPostsLeft } from '../billing/limits';
import { AccountService } from '../core/account.service';
import { MetaClient, type PubMedia } from '../meta/meta.client';
import { SnsService } from '../meta/sns.service';
import { PrismaService } from '../prisma/prisma.service';
import { toPost } from '../views/views';

const CHS: PostChannel[] = ['ig', 'reel', 'story', 'th'];
type Full = Post & { media: PostMedia[]; targets: PostTarget[] };
const INC = { media: true, targets: true } as const;

/** 채널별 본문: 캡션 + 해시태그 (스토리는 글 없음, 스레드는 500자) */
export function captionFor(ch: PostChannel, caption: string, hashtags: string[]) {
  if (ch === 'story') return '';
  const tags = hashtags.map((h) => `#${h.replace(/^#+/, '')}`).join(' ');
  const full = tags ? `${caption.trim()}\n\n${tags}` : caption.trim();
  return ch === 'th' ? full.slice(0, 500) : full.slice(0, 2200);
}

export function aggregateStatus(targets: { status: string }[]): PostStatus {
  const done = targets.filter((t) => t.status === 'done').length;
  if (done && done === targets.filter((t) => t.status !== 'skipped').length) return 'done';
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
  ) {}

  /** AI 게시글 3안 (사람이 기다림) */
  async captions(u: AuthUser, storeId: string, d: { memo: string; media: string[]; channels: PostChannel[] }) {
    const store = await this.access.store(u, storeId);
    const plan = await this.account.plan(store.ownerId);
    if (!plan.sns) throw new ForbiddenException('AI 게시글은 베이직 요금제부터 쓸 수 있어요.');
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
    d: { memo?: string; caption: string; hashtags?: string[]; media?: string[]; channels: PostChannel[]; scheduledAt?: string | null },
  ) {
    const store = await this.access.store(u, storeId);
    const plan = await this.account.plan(store.ownerId);
    if (!plan.sns) throw new ForbiddenException('인스타 · 스레드는 베이직 요금제부터 쓸 수 있어요.');
    const channels = [...new Set(d.channels)].filter((c) => CHS.includes(c));
    if (!channels.length) throw new BadRequestException('올릴 곳을 골라 주세요.');
    const at = d.scheduledAt ? new Date(d.scheduledAt) : null;
    if (at && !Number.isFinite(at.getTime())) throw new BadRequestException('예약 시각이 올바르지 않아요.');
    const hashtags = (d.hashtags ?? []).map((h) => h.replace(/^#+/, '').trim()).filter(Boolean).slice(0, 30);
    const media = (d.media ?? []).slice(0, 10);
    const p = await this.prisma.post.create({
      data: {
        storeId,
        memo: d.memo ?? '',
        caption: d.caption,
        hashtags,
        channels,
        scheduledAt: at,
        status: at && at.getTime() > Date.now() ? 'scheduled' : 'publishing',
        media: { create: media.map((url, i) => ({ url, kind: isVideo(url) ? 'video' : 'image', order: i })) },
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
    d: { memo?: string; caption?: string; hashtags?: string[]; channels?: PostChannel[]; scheduledAt?: string | null; media?: string[] },
  ) {
    const { post } = await this.access.post(u, id);
    if (!['draft', 'scheduled'].includes(post.status)) throw new BadRequestException('이미 올렸거나 올리는 중이에요.');
    const caption = d.caption ?? post.caption;
    const hashtags = d.hashtags?.map((h) => h.replace(/^#+/, '').trim()).filter(Boolean) ?? post.hashtags;
    const channels = d.channels ? [...new Set(d.channels)].filter((c) => CHS.includes(c)) : (post.channels as PostChannel[]);
    const at = d.scheduledAt === undefined ? post.scheduledAt : d.scheduledAt ? new Date(d.scheduledAt) : null;
    await this.prisma.$transaction([
      ...(d.media
        ? [
            this.prisma.postMedia.deleteMany({ where: { postId: id } }),
            this.prisma.postMedia.createMany({
              data: d.media.slice(0, 10).map((url, i) => ({ postId: id, url, kind: isVideo(url) ? 'video' : 'image', order: i })),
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

  async cancel(u: AuthUser, id: string) {
    const { post } = await this.access.post(u, id);
    if (!['draft', 'scheduled'].includes(post.status)) throw new BadRequestException('이미 올렸거나 올리는 중이에요.');
    const p = await this.prisma.post.update({ where: { id }, data: { status: 'canceled' }, include: INC });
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
      const media: PubMedia[] = [...p.media].sort((a, b) => a.order - b.order).map((m) => ({ url: m.url, video: m.kind === 'video' }));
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
              : await this.meta.publishInstagram(o, ch === 'reel' ? 'reel' : ch === 'story' ? 'story' : 'feed', media, t.caption);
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
}

const isVideo = (url: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(url);
