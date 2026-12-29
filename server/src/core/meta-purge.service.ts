import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { kstMonday } from '../common/kst';
import { StorageService } from '../files/storage.service';
import { PrismaService } from '../prisma/prisma.service';

export type MetaChannel = 'ig' | 'th';

/** 연결 채널 → 게시물 채널 (인스타 연결 하나로 피드 · 릴스 · 스토리를 올린다) */
export const POST_CHANNELS_OF: Record<MetaChannel, string[]> = { ig: ['ig', 'reel', 'story'], th: ['th'] };

/** 게시물을 통째로 지울지(남는 채널 없음), 일부 채널만 뺄지 */
export function splitPost(channels: string[], drop: string[]): { remove: true } | { remove: false; keep: string[] } {
  const keep = channels.filter((c) => !drop.includes(c));
  return keep.length ? { remove: false, keep } : { remove: true };
}

export interface PurgeResult {
  comments: number;
  posts: number;
  postTargets: number;
  metrics: number;
  reports: number;
  files: number;
}

/**
 * 인스타 · 스레드에서 가져오거나 올린 데이터 지우기 (탈퇴 · 연결 끊기 · Meta 데이터 삭제 요청).
 * 댓글함(그 채널) · 게시물과 게시 대상 · 미디어 파일(저장소 포함) · 일별 지표(그 채널) · 그 데이터가 들어간 주간 리포트.
 * 토큰은 ConnectionOps.disconnect 가 지운다. 네이버 · 배달앱 데이터는 건드리지 않는다.
 */
@Injectable()
export class MetaPurge {
  private readonly logger = new Logger('MetaPurge');
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async purge(storeIds: string[], channels: MetaChannel[]): Promise<PurgeResult> {
    const r: PurgeResult = { comments: 0, posts: 0, postTargets: 0, metrics: 0, reports: 0, files: 0 };
    if (!storeIds.length || !channels.length) return r;
    const postChs = channels.flatMap((c) => POST_CHANNELS_OF[c]);
    for (const storeId of storeIds) {
      // 주간 리포트: 지울 댓글 · 게시물이 들어간 주를 먼저 모은다 (리포트는 그 주 댓글 전체와 올린 게시물 수로 만든다)
      const weeks = new Set<string>();
      const comments = await this.prisma.inboxItem.findMany({
        where: { storeId, channel: { in: channels } },
        select: { writtenAt: true },
      });
      for (const c of comments) weeks.add(kstMonday(c.writtenAt));
      const posts = await this.prisma.post.findMany({
        where: { storeId, channels: { hasSome: postChs } },
        select: { id: true, channels: true, publishedAt: true, createdAt: true },
      });
      for (const p of posts) weeks.add(kstMonday(p.publishedAt ?? p.createdAt));

      r.comments += (await this.prisma.inboxItem.deleteMany({ where: { storeId, channel: { in: channels } } })).count;

      const removed: string[] = [];
      for (const p of posts) {
        const s = splitPost(p.channels, postChs);
        if (s.remove) {
          removed.push(p.id);
          continue;
        }
        // 다른 채널에도 올린 게시물: 이 채널 게시 대상만 빼고 남긴다 (통계는 채널 구분이 없어 지운다)
        r.postTargets += (
          await this.prisma.postTarget.deleteMany({ where: { postId: p.id, channel: { in: postChs } } })
        ).count;
        await this.prisma.post.update({ where: { id: p.id }, data: { channels: s.keep, stats: Prisma.DbNull } });
      }
      if (removed.length) {
        const media = await this.prisma.postMedia.findMany({
          where: { postId: { in: removed } },
          select: { url: true, sourceUrl: true, overlayUrl: true },
        });
        r.postTargets += await this.prisma.postTarget.count({ where: { postId: { in: removed } } });
        r.posts += (await this.prisma.post.deleteMany({ where: { id: { in: removed } } })).count;
        r.files += await this.removeFiles(media.flatMap((m) => [m.url, m.sourceUrl, m.overlayUrl]));
      }

      r.metrics += (await this.prisma.metricDaily.deleteMany({ where: { storeId, channel: { in: channels } } })).count;
      if (weeks.size)
        r.reports += (await this.prisma.report.deleteMany({ where: { storeId, week: { in: [...weeks] } } })).count;
    }
    return r;
  }

  /** 다른 게시물이 같은 파일을 쓰지 않을 때만 저장소에서 지운다 (posts.service 의 remove 와 같은 규칙) */
  async removeFiles(list: (string | null | undefined)[]): Promise<number> {
    const urls = [...new Set(list.filter((x): x is string => !!x))];
    let n = 0;
    for (const url of urls) {
      const used = await this.prisma.postMedia.count({
        where: { OR: [{ url }, { sourceUrl: url }, { overlayUrl: url }] },
      });
      if (used) continue;
      try {
        await this.storage.remove(url);
        await this.prisma.file.deleteMany({ where: { url } });
        n++;
      } catch (e) {
        this.logger.warn(`파일 지우기 실패 ${url}: ${(e as Error).message}`);
      }
    }
    return n;
  }
}
