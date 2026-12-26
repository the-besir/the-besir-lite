import { Injectable, Logger } from '@nestjs/common';
import { fetchJson, form } from '../common/http';

/**
 * Meta 공식 API (Instagram API with Instagram Login · Threads). 안성깍두기 meta.client.ts 이식.
 * 토큰은 사장님 OAuth 토큰(Connection.oauthEnc)을 쓴다. 여기는 토큰을 받아 부르기만 한다.
 */
export const IG_API = 'https://graph.instagram.com/v21.0';
/** 통합 로그인(비즈니스용 Facebook 로그인)으로 받은 인스타 토큰은 graph.facebook.com 으로 부른다 */
export const FB_API = 'https://graph.facebook.com/v21.0';
export const TH_API = 'https://graph.threads.net/v1.0';
/** 이 토큰으로 인스타를 부를 주소 */
export const igApi = (o: { via?: string }) => (o.via === 'fb' ? FB_API : IG_API);

export interface MetaOauth {
  accessToken: string;
  userId: string;
  /** 앱 범위 사용자 번호 (Meta 연결 해제 · 데이터 삭제 알림의 user_id 와 맞춘다) */
  appUserId?: string;
  /** 'fb': 통합 로그인(2026~ 새 Meta 앱). 없으면 Instagram 로그인(예전 앱) · 스레드 */
  via?: 'fb';
  username: string;
  savedAt: string;
  refreshedAt?: string;
  expiresAt?: string;
}

export interface PubMedia {
  url: string;
  video: boolean;
}

export interface Published {
  id: string;
  url: string | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 막 만든 컨테이너를 Meta 가 아직 못 찾을 때 나는 오류 */
const NOT_YET = /does not exist|cannot be loaded|not ready|Media ID is not available/i;

@Injectable()
export class MetaClient {
  private readonly logger = new Logger(MetaClient.name);

  get<T>(url: string) {
    return fetchJson<T>(url, { label: 'Meta' });
  }

  async post(url: string, params: Record<string, string>) {
    const j = await fetchJson<{ id?: string }>(url, { ...form(params), label: 'Meta' });
    if (!j?.id) throw new Error('Meta: 응답에 id 가 없어요');
    return j.id;
  }

  // ───────── 답글

  replyInstagram(o: MetaOauth, commentId: string, message: string) {
    return this.post(`${igApi(o)}/${encodeURIComponent(commentId)}/replies`, { message, access_token: o.accessToken });
  }

  /** 이 계정이 그 댓글에 이미 단 답글 (앱에서 직접 단 경우 등). 있으면 본문, 없으면 null, 확인 실패면 undefined */
  async ownReply(ch: 'ig' | 'th', o: MetaOauth, commentId: string): Promise<string | null | undefined> {
    const base = ch === 'th' ? TH_API : igApi(o);
    try {
      const j = await this.get<{ data?: { username?: string; text?: string }[] }>(
        `${base}/${encodeURIComponent(commentId)}/replies?fields=username,text&access_token=${encodeURIComponent(o.accessToken)}`,
      );
      const me = o.username.toLowerCase();
      const mine = (j.data ?? []).find((x) => x.username?.toLowerCase() === me);
      return mine ? (mine.text ?? '') : null;
    } catch (e) {
      this.logger.warn(`답글 확인 실패 (${ch} ${commentId}): ${(e as Error).message}`);
      return undefined;
    }
  }

  async replyThreads(o: MetaOauth, replyToId: string, text: string) {
    const id = await this.post(`${TH_API}/me/threads`, {
      media_type: 'TEXT',
      text,
      reply_to_id: replyToId,
      access_token: o.accessToken,
    });
    await this.waitReady(`${TH_API}/${id}?fields=status,error_message&access_token=${encodeURIComponent(o.accessToken)}`, 'status', 120_000);
    return this.publishTh(id, o.accessToken);
  }

  private async publishTh(creation: string, token: string) {
    for (let i = 0; ; i++) {
      try {
        return await this.post(`${TH_API}/me/threads_publish`, { creation_id: creation, access_token: token });
      } catch (e) {
        if (i >= 2 || !NOT_YET.test((e as Error).message)) throw e;
        await sleep(3000 * (i + 1));
      }
    }
  }

  /** 컨테이너가 다 처리될 때까지 (영상은 몇 분) */
  private async waitReady(url: string, field: 'status_code' | 'status', ms = 300_000) {
    const until = Date.now() + ms;
    const start = Date.now();
    for (;;) {
      let j: Record<string, string | undefined>;
      try {
        j = await this.get<Record<string, string | undefined>>(url);
      } catch (e) {
        if (Date.now() - start < 30_000 && NOT_YET.test((e as Error).message)) {
          await sleep(2000);
          continue;
        }
        throw e;
      }
      const st = j[field];
      if (!st || st === 'FINISHED' || st === 'PUBLISHED') return;
      if (st === 'ERROR' || st === 'EXPIRED') throw new Error(`미디어 처리 실패 (${st}${j.error_message ? `: ${j.error_message}` : ''})`);
      if (Date.now() > until) throw new Error('미디어 처리가 너무 오래 걸려요');
      await sleep(5000);
    }
  }

  // ───────── 올리기

  async publishInstagram(o: MetaOauth, kind: 'feed' | 'reel' | 'story', media: PubMedia[], caption: string): Promise<Published> {
    if (!media.length) throw new Error('인스타에는 사진 · 영상이 있어야 해요');
    const t = o.accessToken;
    const ig = o.userId;
    const mk = async (p: Record<string, string>) => {
      const id = await this.post(`${igApi(o)}/${ig}/media`, { ...p, access_token: t });
      await this.waitReady(`${igApi(o)}/${id}?fields=status_code&access_token=${encodeURIComponent(t)}`, 'status_code');
      return id;
    };
    const one = (m: PubMedia): Record<string, string> => (m.video ? { video_url: m.url } : { image_url: m.url });
    let creation: string;
    if (kind === 'reel') {
      const v = media.find((m) => m.video);
      if (!v) throw new Error('릴스는 영상이 있어야 해요');
      creation = await mk({ media_type: 'REELS', video_url: v.url, caption });
    } else if (kind === 'story') {
      creation = await mk({ media_type: 'STORIES', ...one(media[0]) });
    } else if (media.length === 1) {
      creation = await mk({ ...(media[0].video ? { media_type: 'REELS' } : {}), ...one(media[0]), caption });
    } else {
      const children: string[] = [];
      for (const m of media.slice(0, 10))
        children.push(await mk({ is_carousel_item: 'true', ...(m.video ? { media_type: 'VIDEO' } : {}), ...one(m) }));
      creation = await mk({ media_type: 'CAROUSEL', children: children.join(','), caption });
    }
    const id = await this.post(`${igApi(o)}/${ig}/media_publish`, { creation_id: creation, access_token: t });
    const p = await this.get<{ permalink?: string }>(`${igApi(o)}/${id}?fields=permalink&access_token=${encodeURIComponent(t)}`).catch(() => ({ permalink: undefined }));
    return { id, url: p.permalink ?? null };
  }

  async publishThreads(o: MetaOauth, media: PubMedia[], text: string): Promise<Published> {
    const t = o.accessToken;
    const mk = async (p: Record<string, string>) => {
      const id = await this.post(`${TH_API}/me/threads`, { ...p, access_token: t });
      await this.waitReady(`${TH_API}/${id}?fields=status,error_message&access_token=${encodeURIComponent(t)}`, 'status');
      return id;
    };
    const one = (m: PubMedia): Record<string, string> =>
      m.video ? { media_type: 'VIDEO', video_url: m.url } : { media_type: 'IMAGE', image_url: m.url };
    const txt = text.slice(0, 500);
    let creation: string;
    if (!media.length) creation = await mk({ media_type: 'TEXT', text: txt });
    else if (media.length === 1) creation = await mk({ ...one(media[0]), text: txt });
    else {
      const children: string[] = [];
      for (const m of media.slice(0, 10)) children.push(await mk({ ...one(m), is_carousel_item: 'true' }));
      creation = await mk({ media_type: 'CAROUSEL', children: children.join(','), text: txt });
    }
    const id = await this.publishTh(creation, t);
    const p = await this.get<{ permalink?: string }>(`${TH_API}/${id}?fields=permalink&access_token=${encodeURIComponent(t)}`).catch(() => ({ permalink: undefined }));
    return { id, url: p.permalink ?? null };
  }

  // ───────── 읽기

  /** 인스타 최근 게시물 + 댓글 */
  async igRecent(o: MetaOauth, limit = 10) {
    const tk = encodeURIComponent(o.accessToken);
    const media = await this.get<{
      data?: { id: string; caption?: string; permalink?: string; media_url?: string; thumbnail_url?: string; comments_count?: number; timestamp?: string }[];
    }>(`${igApi(o)}/${o.userId}/media?fields=id,caption,permalink,media_url,thumbnail_url,comments_count,timestamp&limit=${limit}&access_token=${tk}`);
    return media.data ?? [];
  }

  async igComments(o: MetaOauth, mediaId: string) {
    const j = await this.get<{ data?: { id: string; text?: string; username?: string; timestamp?: string }[] }>(
      `${igApi(o)}/${mediaId}/comments?fields=id,text,username,timestamp&limit=50&access_token=${encodeURIComponent(o.accessToken)}`,
    );
    return j.data ?? [];
  }

  async igFollowers(o: MetaOauth): Promise<number | null> {
    const j = await this.get<{ followers_count?: number }>(
      `${igApi(o)}/${o.userId}?fields=followers_count&access_token=${encodeURIComponent(o.accessToken)}`,
    ).catch(() => null);
    return j?.followers_count ?? null;
  }

  async thRecent(o: MetaOauth, limit = 10) {
    const j = await this.get<{ data?: { id: string; text?: string; permalink?: string; timestamp?: string }[] }>(
      `${TH_API}/me/threads?fields=id,text,permalink,timestamp&limit=${limit}&access_token=${encodeURIComponent(o.accessToken)}`,
    );
    return j.data ?? [];
  }

  async thReplies(o: MetaOauth, postId: string) {
    const j = await this.get<{ data?: { id: string; text?: string; username?: string; timestamp?: string }[] }>(
      `${TH_API}/${postId}/replies?fields=id,text,username,timestamp&access_token=${encodeURIComponent(o.accessToken)}`,
    );
    return j.data ?? [];
  }

  /** 60일 토큰 연장. 새 토큰 · 남은 초. 통합 로그인 사용자 토큰은 fb_exchange_token 으로 다시 받는다 */
  async refresh(kind: 'ig' | 'th', token: string, via?: string) {
    const t = encodeURIComponent(token);
    if (kind === 'ig' && via === 'fb') {
      const id = process.env.META_IG_APP_ID ?? '';
      const sec = process.env.META_IG_APP_SECRET ?? '';
      return this.get<{ access_token?: string; expires_in?: number }>(
        `${FB_API}/oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(sec)}&fb_exchange_token=${t}`,
      );
    }
    const url =
      kind === 'ig'
        ? `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${t}`
        : `https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=${t}`;
    return this.get<{ access_token?: string; expires_in?: number }>(url);
  }
}

/** 연장할 때가 됐는지 (안성깍두기 meta-rules.shouldRefresh) */
export function shouldRefresh(o: { savedAt?: string; refreshedAt?: string; expiresAt?: string; via?: string }, now = Date.now()) {
  // 통합 로그인 시스템 사용자 토큰은 만료가 없다
  if (o.via === 'fb' && !o.expiresAt) return false;
  const since = Date.parse(o.refreshedAt ?? o.savedAt ?? '');
  if (Number.isFinite(since) && now - since < 86_400_000) return false;
  if (!Number.isFinite(since)) return true;
  const exp = Date.parse(o.expiresAt ?? '');
  if (Number.isFinite(exp) && exp - now < 14 * 86_400_000) return true;
  return now - since >= 7 * 86_400_000;
}
