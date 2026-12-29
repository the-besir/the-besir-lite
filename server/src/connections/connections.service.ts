import { BadRequestException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { CHANNEL_KEYS, CHANNELS, channelsUpTo, hasDeliverySales, josa, maskId, type ChannelKey } from '@lite/shared';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types';
import { StoreAccess } from '../auth/store-access';
import { allowsChannel, channelBlockedReason } from '../billing/limits';
import { decryptJson, encryptField, encryptJson, randomToken } from '../common/crypto';
import { apiUrl, appUrl, env, litePhase } from '../common/env';
import { fetchJson, form } from '../common/http';
import { AccountService } from '../core/account.service';
import { AuditService } from '../core/audit.service';
import { ConnectionOps } from '../core/connection-ops.service';
import { MetaPurge } from '../core/meta-purge.service';
import { JobsService } from '../jobs/jobs.service';
import { kindFor } from '../jobs/kinds';
import type { MetaOauth } from '../meta/meta.client';
import { parseSignedRequest } from './meta-callbacks';
import { SnsService } from '../meta/sns.service';
import { PrismaService } from '../prisma/prisma.service';
import { emptyConnection, toConnection } from '../views/views';

const IG_SCOPES = [
  'instagram_business_basic',
  'instagram_business_content_publish',
  'instagram_business_manage_comments',
  'instagram_business_manage_insights',
];
const TH_SCOPES = ['threads_basic', 'threads_content_publish', 'threads_read_replies', 'threads_manage_replies'];

interface OauthState {
  typ: 'oauth';
  ch: 'ig' | 'th';
  storeId: string;
  uid: string;
}

@Injectable()
export class ConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccess,
    private readonly account: AccountService,
    private readonly jobs: JobsService,
    private readonly ops: ConnectionOps,
    private readonly audit: AuditService,
    private readonly jwt: JwtService,
    private readonly sns: SnsService,
    private readonly purge: MetaPurge,
  ) {}

  async list(u: AuthUser, storeId: string) {
    await this.access.store(u, storeId);
    const L = await this.prisma.connection.findMany({ where: { storeId } });
    const by = new Map(L.map((c) => [c.channel, c]));
    const pos = by.get('pos');
    const vendor = pos?.posVendor ? await this.prisma.posVendor.findUnique({ where: { key: pos.posVendor } }) : null;
    return CHANNEL_KEYS.map((ch) => {
      const c = by.get(ch);
      if (!c) return emptyConnection(storeId, ch);
      const v = toConnection(c);
      return ch === 'pos' && v.pos ? { ...v, pos: { ...v.pos, vendorName: vendor?.name ?? null } } : v;
    });
  }

  async get(u: AuthUser, id: string) {
    const { conn } = await this.access.connection(u, id);
    return toConnection(conn);
  }

  /** 아이디 · 비번 채널 (네이버 · 배달앱 · POS): 저장하고 맥미니 로그인 작업을 쌓는다 */
  async connectPassword(u: AuthUser, storeId: string, channel: string, username: string, password: string) {
    const store = await this.access.store(u, storeId);
    if (!(channel in CHANNELS)) throw new BadRequestException('모르는 채널이에요.');
    const ch = channel as ChannelKey;
    const meta = CHANNELS[ch];
    if (ch === 'pos') throw new BadRequestException('POS 는 접속 사이트 주소까지 넣어 연결해 주세요.');
    if (meta.auth !== 'password') throw new BadRequestException(`${josa(meta.label, '은/는')} 로그인 버튼으로 연결해 주세요.`);
    if (!channelsUpTo(litePhase()).some((c) => c.key === ch) && !hasDeliverySales(ch)) throw new BadRequestException(`${meta.label} 연결은 아직 준비 중이에요.`);
    const plan = await this.account.setupPlan(store.ownerId);
    if (!allowsChannel(plan, ch)) throw new ForbiddenException(channelBlockedReason(plan, ch));
    const kind = kindFor(ch, 'login');
    if (!kind) throw new BadRequestException('이 채널은 연결할 수 없어요.');
    const data = {
      status: 'connecting' as const,
      account: maskId(username.trim()),
      usernameEnc: encryptField(username.trim()),
      passwordEnc: encryptField(password),
      error: null,
      challenge: Prisma.DbNull,
    };
    const c = await this.prisma.connection.upsert({
      where: { storeId_channel: { storeId, channel: ch } },
      create: { storeId, channel: ch, ...data },
      update: data,
    });
    await this.jobs.cancelForConnection(c.id);
    await this.jobs.enqueue(kind, {}, { connectionId: c.id, storeId, priority: 1, maxAttempts: 1, dedupeKey: `login:${c.id}` });
    await this.audit.log({ actorId: u.id, action: 'connection.connect', target: 'Connection', targetId: c.id, diff: { channel: ch } });
    return toConnection(c);
  }

  /**
   * 재인증 요청: 저장해 둔 아이디 · 비번으로 로그인을 처음부터 다시 (지금 기다리는 보안 확인은 취소).
   * 보안 확인 문제가 안 보이거나 이해가 안 될 때 새 문제를 받는다
   */
  async relogin(u: AuthUser, id: string) {
    const { conn } = await this.access.connection(u, id);
    const ch = conn.channel as ChannelKey;
    if (CHANNELS[ch]?.auth !== 'password') throw new BadRequestException('로그인 버튼으로 다시 연결해 주세요.');
    if (!conn.usernameEnc || !conn.passwordEnc) throw new BadRequestException('아이디 · 비밀번호를 다시 넣어 주세요.');
    if (conn.status === 'pending') throw new BadRequestException('POS 연동을 준비하고 있어요. 준비되면 바로 로그인해요.');
    const kind = kindFor(ch, 'login');
    if (!kind) throw new BadRequestException('이 채널은 연결할 수 없어요.');
    await this.jobs.cancelForConnection(conn.id);
    const c = await this.prisma.connection.update({
      where: { id: conn.id },
      data: { status: 'connecting', error: null, challenge: Prisma.DbNull },
    });
    await this.jobs.enqueue(kind, {}, { connectionId: c.id, storeId: c.storeId, priority: 1, maxAttempts: 1, dedupeKey: `login:${c.id}` });
    await this.audit.log({ actorId: u.id, action: 'connection.relogin', target: 'Connection', targetId: c.id, diff: { channel: ch } });
    return toConnection(c);
  }

  /** 사장님이 추가 인증에 답함 (approve 는 빈 값) */
  async answer(u: AuthUser, id: string, answer: string) {
    const { conn } = await this.access.connection(u, id);
    if (conn.status !== 'challenge') throw new BadRequestException('지금은 추가 인증을 기다리고 있지 않아요.');
    const j = await this.prisma.job.findFirst({
      where: { connectionId: id, state: 'challenge' },
      orderBy: { createdAt: 'desc' },
    });
    if (!j) throw new BadRequestException('인증 시간이 지났어요. 다시 연결해 주세요.');
    const ch = (j.challenge ?? {}) as Record<string, unknown>;
    if (typeof ch.expiresAt === 'string' && Date.parse(ch.expiresAt) < Date.now())
      throw new BadRequestException('인증 시간이 지났어요. 다시 연결해 주세요.');
    await this.prisma.job.update({
      where: { id: j.id },
      data: { challenge: { ...ch, answer: answer.trim(), answeredAt: new Date().toISOString() } as Prisma.InputJsonValue },
    });
    const c = await this.prisma.connection.update({
      where: { id },
      data: { status: 'connecting', challenge: Prisma.DbNull },
    });
    return toConnection(c);
  }

  /**
   * 로그인 취소 (로그인 중 · 추가 인증 기다림일 때). 맥미니 작업을 취소한다(늦게 끝나도 서버가 받지 않는다).
   * 전에 잘 쓰던 연결(재인증 중)이면 '다시 로그인' 상태로 두고, 처음 연결이면 계정까지 지워 연결 전으로 돌린다
   */
  async cancelLogin(u: AuthUser, id: string) {
    const { conn } = await this.access.connection(u, id);
    if (conn.status !== 'connecting' && conn.status !== 'challenge') throw new BadRequestException('지금은 로그인 중이 아니에요.');
    await this.jobs.cancelForConnection(conn.id, '사장님이 로그인을 취소');
    if (conn.lastSyncAt) {
      const c = await this.prisma.connection.update({
        where: { id: conn.id },
        data: { status: 'needs_login', error: '로그인을 취소했어요. 다시 연결하려면 재인증을 눌러 주세요.', challenge: Prisma.DbNull },
      });
      await this.audit.log({ actorId: u.id, action: 'connection.cancel-login', target: 'Connection', targetId: c.id, diff: { channel: c.channel } });
      return toConnection(c);
    }
    await this.ops.disconnect(conn);
    await this.audit.log({ actorId: u.id, action: 'connection.cancel-login', target: 'Connection', targetId: conn.id, diff: { channel: conn.channel } });
    return emptyConnection(conn.storeId, conn.channel as ChannelKey);
  }

  async remove(u: AuthUser, id: string) {
    const { conn } = await this.access.connection(u, id);
    await this.ops.disconnect(conn);
    // 인스타 · 스레드는 끊으면 그 채널에서 가져온 댓글 · 게시물 · 지표도 지운다 (Meta 검수 설명대로)
    const purged = conn.channel === 'ig' || conn.channel === 'th' ? await this.purge.purge([conn.storeId], [conn.channel]) : null;
    await this.audit.log({ actorId: u.id, action: 'connection.delete', target: 'Connection', targetId: id, diff: { channel: conn.channel, ...(purged ? { purged } : {}) } });
    return { ok: true };
  }

  // ───────── 인스타 · 스레드 OAuth

  private app(ch: 'ig' | 'th') {
    const id = env(ch === 'ig' ? 'META_IG_APP_ID' : 'META_TH_APP_ID');
    const secret = env(ch === 'ig' ? 'META_IG_APP_SECRET' : 'META_TH_APP_SECRET');
    if (!id || !secret) throw new ServiceUnavailableException(`${CHANNELS[ch].label} 연결이 설정되지 않았어요.`);
    // 인스타 새 앱(2026~)은 통합 로그인: 구성 ID 가 있으면 비즈니스용 Facebook 로그인 창을 쓴다
    const configId = ch === 'ig' ? env('META_IG_CONFIG_ID') : null;
    return { id, secret, configId, redirect: `${apiUrl()}/api/v1/oauth/${ch}/callback` };
  }

  async oauthStart(u: AuthUser, channel: string, storeId: string) {
    if (channel !== 'ig' && channel !== 'th') throw new BadRequestException('인스타 · 스레드만 로그인으로 연결해요.');
    const store = await this.access.store(u, storeId);
    const plan = await this.account.setupPlan(store.ownerId);
    if (!allowsChannel(plan, channel)) throw new ForbiddenException(channelBlockedReason(plan, channel));
    const a = this.app(channel);
    const state = this.jwt.sign({ typ: 'oauth', ch: channel, storeId, uid: u.id } satisfies OauthState, { expiresIn: '15m' });
    if (a.configId)
      return `https://www.facebook.com/dialog/oauth?${new URLSearchParams({
        client_id: a.id,
        config_id: a.configId,
        display: 'popup',
        override_default_response_type: 'true',
        redirect_uri: a.redirect,
        response_type: 'code',
        state,
        // Meta 대시보드 '로그인 URL'과 같게: 브라우저의 페이스북 계정으로 바로 넘어가지 않고
        // 로그인 방법(인스타 계정 포함)을 고르게 한다. 없으면 페이스북 로그인 화면만 뜬다
        prompt: 'login',
      })}`;
    const qs = new URLSearchParams({
      client_id: a.id,
      redirect_uri: a.redirect,
      response_type: 'code',
      scope: (channel === 'ig' ? IG_SCOPES : TH_SCOPES).join(','),
      state,
    });
    // 스레드 #weblink: 휴대폰에서 스레드 앱이 이 주소를 가로채 열지 않게 (스레드 앱 링크 설정의 제외 표시)
    return channel === 'ig' ? `https://www.instagram.com/oauth/authorize?${qs}` : `https://www.threads.com/oauth/authorize?${qs}#weblink`;
  }

  /** Meta 에서 돌아옴: 코드 → 짧은 토큰 → 60일 토큰 → 저장. 앱 주소(돌아갈 곳)를 돌려준다 */
  async oauthCallback(channel: string, code: string | undefined, state: string | undefined, error?: string) {
    const back = (q: string) => `${appUrl()}/settings/connections?${q}`;
    if (channel !== 'ig' && channel !== 'th') return back('error=channel');
    if (error || !code || !state) return back(`error=${encodeURIComponent(error ?? 'denied')}&ch=${channel}`);
    let st: OauthState;
    try {
      st = this.jwt.verify<OauthState>(state);
    } catch {
      return back(`error=state&ch=${channel}`);
    }
    if (st.typ !== 'oauth' || st.ch !== channel) return back(`error=state&ch=${channel}`);
    try {
      const a = this.app(channel);
      const o = channel === 'th' ? await this.thToken(a, code) : a.configId ? await this.igUnifiedToken(a, code) : await this.igToken(a, code);
      const data = {
        status: 'connected' as const,
        account: `@${o.username}`,
        oauthEnc: encryptJson(o),
        error: null,
        nextCollectAt: new Date(),
      };
      const c = await this.prisma.connection.upsert({
        where: { storeId_channel: { storeId: st.storeId, channel } },
        create: { storeId: st.storeId, channel, ...data },
        update: data,
      });
      await this.audit.log({ actorId: st.uid, action: 'connection.oauth', target: 'Connection', targetId: c.id, diff: { channel, username: o.username } });
      void this.sns.sync(c).catch(() => undefined);
      return back(`ok=${channel}`);
    } catch (e) {
      return back(`error=${encodeURIComponent((e as Error).message.slice(0, 120))}&ch=${channel}`);
    }
  }

  /**
   * Meta 가 알려 줌: 사용자가 인스타 · 스레드 설정에서 우리 앱을 지웠거나(deauthorize) 데이터 삭제를 요청함(deletion).
   * 그 계정의 연결을 끊고 토큰을 지운다. deletion 이면 그 채널에서 가져온 댓글 · 게시물 · 지표 · 리포트도 지운다 (끊기 · 탈퇴와 같은 범위)
   */
  async metaCallback(channel: string, kind: 'deauthorize' | 'deletion', signed: string | undefined) {
    if (channel !== 'ig' && channel !== 'th') throw new BadRequestException('모르는 채널이에요.');
    const a = this.app(channel);
    const req = parseSignedRequest(signed, a.secret);
    if (!req) throw new BadRequestException('signed_request 가 맞지 않아요.');
    const conns = await this.prisma.connection.findMany({ where: { channel, oauthEnc: { not: null } } });
    const hit = conns.filter((c) => {
      const o = decryptJson<MetaOauth>(c.oauthEnc);
      return !!o && (o.appUserId === req.user_id || o.userId === req.user_id);
    });
    for (const c of hit) {
      await this.ops.disconnect(c);
      const purged = kind === 'deletion' ? await this.purge.purge([c.storeId], [channel]) : null;
      await this.audit.log({ actorId: null, action: `connection.meta-${kind}`, target: 'Connection', targetId: c.id, diff: { channel, metaUser: req.user_id, ...(purged ? { purged } : {}) } });
    }
    if (kind === 'deauthorize') return { ok: true, matched: hit.length };
    const code = `del_${randomToken(9)}`;
    return { url: `${appUrl()}/privacy?deletion=${code}`, confirmation_code: code };
  }

  /**
   * 통합 로그인(비즈니스용 Facebook 로그인, 구성 ID): 코드 → 토큰(시스템 사용자 토큰이면 만료 없음) →
   * 허용한 인스타 계정 번호(debug_token 의 granular_scopes) → 사용자 이름
   */
  private async igUnifiedToken(a: { id: string; secret: string; redirect: string }, code: string): Promise<MetaOauth> {
    const FB = 'https://graph.facebook.com/v21.0';
    const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
    let tok = await fetchJson<{ access_token: string; expires_in?: number }>(
      `${FB}/oauth/access_token?${q({ client_id: a.id, client_secret: a.secret, redirect_uri: a.redirect, code })}`,
      { label: '인스타' },
    );
    // 사용자 토큰(짧은 것)이면 60일 토큰으로 바꾼다. 시스템 사용자 토큰은 expires_in 이 없다
    if (tok.expires_in && tok.expires_in < 30 * 86_400)
      tok = await fetchJson<{ access_token: string; expires_in?: number }>(
        `${FB}/oauth/access_token?${q({ grant_type: 'fb_exchange_token', client_id: a.id, client_secret: a.secret, fb_exchange_token: tok.access_token })}`,
        { label: '인스타' },
      );
    const t = tok.access_token;
    const dbg = await fetchJson<{ data?: { user_id?: string; expires_at?: number; granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(
      `${FB}/debug_token?${q({ input_token: t, access_token: `${a.id}|${a.secret}` })}`,
      { label: '인스타' },
    );
    // 통합 로그인(시스템 사용자 토큰)은 연결한 인스타 계정을 여기서 준다 (페이스북 페이지 없이)
    const assigned = await fetchJson<{ data?: { id: string; username?: string }[] }>(
      `${FB}/me/assigned_instagram_accounts?${q({ fields: 'id,username', access_token: t })}`,
      { label: '인스타' },
    ).catch(() => ({ data: [] as { id: string; username?: string }[] }));
    const scopes = dbg.data?.granular_scopes ?? [];
    let igIds = [
      ...(assigned.data ?? []).map((a) => a.id),
      ...new Set(scopes.filter((g) => /^instagram_/.test(g.scope)).flatMap((g) => g.target_ids ?? [])),
    ];
    // 페이지에 붙은 인스타로 허용했으면 페이지에서 찾는다
    if (!igIds.length) {
      const pages = await fetchJson<{ data?: { instagram_business_account?: { id: string } }[] }>(
        `${FB}/me/accounts?${q({ fields: 'instagram_business_account', access_token: t })}`,
        { label: '인스타' },
      ).catch(() => ({ data: [] }));
      igIds = (pages.data ?? []).map((p) => p.instagram_business_account?.id).filter((x): x is string => !!x);
    }
    if (!igIds.length) throw new Error('허용한 인스타 계정이 없어요. 연결할 때 인스타 계정을 골라 주세요');
    const me = await fetchJson<{ id: string; username: string }>(`${FB}/${igIds[0]}?${q({ fields: 'id,username', access_token: t })}`, { label: '인스타' });
    const now = Date.now();
    const exp = tok.expires_in ? now + tok.expires_in * 1000 : dbg.data?.expires_at ? dbg.data.expires_at * 1000 : 0;
    return {
      accessToken: t,
      userId: String(me.id),
      appUserId: dbg.data?.user_id ? String(dbg.data.user_id) : undefined,
      username: me.username,
      via: 'fb',
      savedAt: new Date(now).toISOString(),
      ...(exp ? { expiresAt: new Date(exp).toISOString() } : {}),
    };
  }

  private async igToken(a: { id: string; secret: string; redirect: string }, code: string): Promise<MetaOauth> {
    const short = await fetchJson<{ access_token: string; user_id: number | string }>('https://api.instagram.com/oauth/access_token', {
      ...form({ client_id: a.id, client_secret: a.secret, grant_type: 'authorization_code', redirect_uri: a.redirect, code }),
      label: '인스타',
    });
    const long = await fetchJson<{ access_token: string; expires_in?: number }>(
      `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(a.secret)}&access_token=${encodeURIComponent(short.access_token)}`,
      { label: '인스타' },
    );
    const me = await fetchJson<{ user_id?: string; id: string; username: string }>(
      `https://graph.instagram.com/v21.0/me?fields=user_id,username&access_token=${encodeURIComponent(long.access_token)}`,
      { label: '인스타' },
    );
    const now = Date.now();
    return {
      accessToken: long.access_token,
      userId: String(me.user_id ?? me.id ?? short.user_id),
      appUserId: String(me.id ?? short.user_id),
      username: me.username,
      savedAt: new Date(now).toISOString(),
      ...(long.expires_in ? { expiresAt: new Date(now + long.expires_in * 1000).toISOString() } : {}),
    };
  }

  private async thToken(a: { id: string; secret: string; redirect: string }, code: string): Promise<MetaOauth> {
    const short = await fetchJson<{ access_token: string; user_id: number | string }>('https://graph.threads.net/oauth/access_token', {
      ...form({ client_id: a.id, client_secret: a.secret, grant_type: 'authorization_code', redirect_uri: a.redirect, code }),
      label: '스레드',
    });
    const long = await fetchJson<{ access_token: string; expires_in?: number }>(
      `https://graph.threads.net/access_token?grant_type=th_exchange_token&client_secret=${encodeURIComponent(a.secret)}&access_token=${encodeURIComponent(short.access_token)}`,
      { label: '스레드' },
    );
    const me = await fetchJson<{ id: string; username: string }>(
      `https://graph.threads.net/v1.0/me?fields=id,username&access_token=${encodeURIComponent(long.access_token)}`,
      { label: '스레드' },
    );
    const now = Date.now();
    return {
      accessToken: long.access_token,
      userId: String(me.id ?? short.user_id),
      appUserId: String(short.user_id ?? me.id),
      username: me.username,
      savedAt: new Date(now).toISOString(),
      ...(long.expires_in ? { expiresAt: new Date(now + long.expires_in * 1000).toISOString() } : {}),
    };
  }
}
