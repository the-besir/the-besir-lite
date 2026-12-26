import { Injectable, Logger } from '@nestjs/common';
import type { Connection, InboxItem } from '@prisma/client';
import { AiPlanner } from '../ai/ai-planner.service';
import { decryptJson, encryptJson } from '../common/crypto';
import { dbDate, kstDate } from '../common/kst';
import { PrismaService } from '../prisma/prisma.service';
import { MetaClient, shouldRefresh, type MetaOauth } from './meta.client';

/** 인스타 · 스레드 (서버가 Meta API 로 직접): 댓글 수집 · 답글 · 팔로워 · 토큰 연장 */
@Injectable()
export class SnsService {
  private readonly logger = new Logger(SnsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly meta: MetaClient,
    private readonly planner: AiPlanner,
  ) {}

  oauthOf(c: Pick<Connection, 'oauthEnc'> | null | undefined): MetaOauth | null {
    const o = decryptJson<MetaOauth>(c?.oauthEnc);
    return o?.accessToken ? o : null;
  }

  async connectionFor(storeId: string, ch: 'ig' | 'th') {
    const c = await this.prisma.connection.findUnique({ where: { storeId_channel: { storeId, channel: ch } } });
    return c && c.status === 'connected' && this.oauthOf(c) ? c : null;
  }

  /** 이 계정이 그 댓글에 이미 단 답글 (있으면 본문, 없으면 null, 모르면 undefined) */
  ownReply(ch: 'ig' | 'th', o: MetaOauth, commentId: string) {
    return this.meta.ownReply(ch, o, commentId);
  }

  /** 댓글에 답글 올리기 (바로). 결과를 item 에 남기고 돌려준다 */
  async reply(item: InboxItem, body: string): Promise<InboxItem> {
    const ch = item.channel as 'ig' | 'th';
    const c = await this.connectionFor(item.storeId, ch);
    const o = this.oauthOf(c);
    if (!o)
      return this.prisma.inboxItem.update({
        where: { id: item.id },
        data: { replyStatus: 'failed', replyBody: body, replyError: '계정 연결이 끊겼어요. 다시 연결해 주세요.' },
      });
    try {
      const id = ch === 'ig' ? await this.meta.replyInstagram(o, item.externalId, body) : await this.meta.replyThreads(o, item.externalId, body);
      return this.prisma.inboxItem.update({
        where: { id: item.id },
        data: { replyStatus: 'posted', replyBody: body, replyAt: new Date(), replyError: null, replyExternalId: id },
      });
    } catch (e) {
      return this.prisma.inboxItem.update({
        where: { id: item.id },
        data: { replyStatus: 'failed', replyBody: body, replyError: (e as Error).message.slice(0, 300) },
      });
    }
  }

  /** 일괄 · 자동 답글로 등록 대기(queued)가 된 ig · th 답글 올리기 (루틴) */
  async postQueued(limit = 30) {
    const L = await this.prisma.inboxItem.findMany({
      where: { channel: { in: ['ig', 'th'] }, replyStatus: 'queued', replyBody: { not: null } },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });
    let ok = 0;
    for (const it of L) if ((await this.reply(it, it.replyBody!)).replyStatus === 'posted') ok++;
    return { tried: L.length, ok };
  }

  /** 새 댓글 수집 + 팔로워 (연결 하나) */
  async sync(c: Connection) {
    const o = this.oauthOf(c);
    if (!o) return { comments: 0, error: '계정 연결이 끊겼어요. 다시 연결해 주세요.' };
    const ch = c.channel as 'ig' | 'th';
    let error: string | null = null;
    const me = o.username.toLowerCase();
    let fresh = 0;
    try {
      if (ch === 'ig') {
        for (const m of (await this.meta.igRecent(o, 10)).filter((x) => (x.comments_count ?? 0) > 0)) {
          const L = await this.meta.igComments(o, m.id);
          fresh += await this.save(c.storeId, 'ig', me, L, {
            id: m.id,
            caption: m.caption ?? '',
            thumb: m.thumbnail_url ?? m.media_url ?? null,
            url: m.permalink ?? null,
          });
        }
      } else {
        for (const p of await this.meta.thRecent(o, 10)) {
          const L = await this.meta.thReplies(o, p.id);
          fresh += await this.save(c.storeId, 'th', me, L, { id: p.id, caption: p.text ?? '', thumb: null, url: p.permalink ?? null });
        }
      }
      // 스레드 팔로워는 화면에 보여 주지 않아 가져오지 않는다 (threads_manage_insights 권한도 받지 않는다)
      const followers = ch === 'ig' ? await this.meta.igFollowers(o) : null;
      if (followers != null) {
        const date = dbDate(kstDate());
        await this.prisma.metricDaily.upsert({
          where: { storeId_channel_date: { storeId: c.storeId, channel: ch, date } },
          create: { storeId: c.storeId, channel: ch, date, followers },
          update: { followers },
        });
      }
      await this.prisma.connection.update({ where: { id: c.id }, data: { lastSyncAt: new Date(), error: null } });
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      const expired = /OAuth|token|190|expired/i.test(msg);
      await this.prisma.connection.update({
        where: { id: c.id },
        data: { error: msg, ...(expired ? { status: 'needs_login' } : {}) },
      });
      this.logger.warn(`${ch} 수집 실패 ${c.id}: ${msg}`);
      error = msg;
    }
    if (fresh) await this.planner.afterCollect(c.storeId);
    return { comments: fresh, error };
  }

  private async save(
    storeId: string,
    ch: 'ig' | 'th',
    me: string,
    L: { id: string; text?: string; username?: string; timestamp?: string }[],
    post: { id: string; caption: string; thumb: string | null; url: string | null },
  ) {
    // 내 계정이 단 댓글(답글)은 빼고, 이미 있는 것은 건너뛴다
    const rows = L.filter((x) => x.text && (x.username ?? '').toLowerCase() !== me);
    if (!rows.length) return 0;
    const r = await this.prisma.inboxItem.createMany({
      data: rows.map((x) => ({
        storeId,
        channel: ch,
        kind: 'comment',
        externalId: x.id,
        author: x.username ? `@${x.username}` : null,
        body: x.text!.slice(0, 2000),
        writtenAt: x.timestamp ? new Date(x.timestamp) : new Date(),
        postExternalId: post.id,
        postCaption: post.caption.slice(0, 500),
        postThumb: post.thumb,
        postUrl: post.url,
        url: post.url,
      })),
      skipDuplicates: true,
    });
    return r.count;
  }

  /** 60일 토큰을 만료 전에 연장 (매주) */
  async refreshTokens() {
    const L = await this.prisma.connection.findMany({ where: { channel: { in: ['ig', 'th'] }, oauthEnc: { not: null } } });
    let refreshed = 0;
    const failed: string[] = [];
    for (const c of L) {
      const o = this.oauthOf(c);
      if (!o || !shouldRefresh(o)) continue;
      try {
        const j = await this.meta.refresh(c.channel as 'ig' | 'th', o.accessToken, o.via);
        if (!j.access_token) throw new Error('새 토큰이 오지 않았어요');
        const now = new Date();
        await this.prisma.connection.update({
          where: { id: c.id },
          data: {
            oauthEnc: encryptJson({
              ...o,
              accessToken: j.access_token,
              refreshedAt: now.toISOString(),
              ...(j.expires_in ? { expiresAt: new Date(now.getTime() + j.expires_in * 1000).toISOString() } : {}),
            }),
          },
        });
        refreshed++;
      } catch (e) {
        failed.push(c.id);
        await this.prisma.connection.update({
          where: { id: c.id },
          data: { error: `토큰 연장 실패: ${(e as Error).message}`.slice(0, 300) },
        });
      }
    }
    return { status: failed.length ? 'partial' : 'ok', refreshed, failed };
  }
}
