import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import { CHANNELS, hasDeliveryReviews, SALES_CHANNELS, type ChannelKey } from '@lite/shared';
import { Prisma, type Job, type Worker } from '@prisma/client';
import { AiPlanner } from '../ai/ai-planner.service';
import { effectivePlan } from '../billing/limits';
import { decryptField, encryptField, tryDecrypt } from '../common/crypto';
import { dbDate, kstDate } from '../common/kst';
import { profileOf } from '../core/connection-ops.service';
import { NaverPlacesService, parsePlaces } from '../stores/naver-places';
import { StorageService } from '../files/storage.service';
import { JobsService } from '../jobs/jobs.service';
import {
  BROWSER_KINDS,
  channelOfKind,
  isLoginKind,
  isReplyKind,
  isReviewsKind,
  kindFor,
} from '../jobs/kinds';
import { NotificationsService } from '../notifications/notifications.service';
import { PosService } from '../pos/pos.service';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { isSalesKind, SalesService } from '../sales/sales.service';
import { FAIL_STREAK, failStreakAlert, parsePlaceStats, parseReviews } from './results';

/** 추가 인증은 4분까지 기다린다 */
export const CHALLENGE_MS = 4 * 60_000;

type P = Record<string, any>;

/** 맥미니 수집기 규격 v2 (docs/API.md 마지막 장, the-besir-collector CONTRACT) */
@Injectable()
export class CollectorService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CollectorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly notes: NotificationsService,
    private readonly planner: AiPlanner,
    private readonly storage: StorageService,
    private readonly places: NaverPlacesService,
    private readonly sales: SalesService,
    private readonly pos: PosService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.JOB_WORKER === 'off' || process.env.ROUTINES === 'off') return;
    void this.healReviewLogouts().catch((e: Error) => this.logger.warn(`리뷰 로그인 되살리기 오류: ${e.message}`));
  }

  /**
   * 한 번만: 2026-12-30 배달앱 리뷰 작업에 계정을 안 붙여 보내서(요기요 · 배달특급은 매번 다시 로그인) '로그인이 풀렸어요'로 끊긴 연결을
   * 저장된 계정으로 다시 로그인시킨다. 리뷰 작업 때문에 끊긴 것만 (사장님이 직접 끊거나 비번이 틀린 것은 건드리지 않는다)
   */
  async healReviewLogouts() {
    const since = new Date('2026-12-30T05:00:00Z');
    const L = await this.prisma.connection.findMany({
      where: { status: 'needs_login', updatedAt: { gte: since }, usernameEnc: { not: null }, passwordEnc: { not: null } },
      take: 500,
    });
    let n = 0;
    for (const c of L) {
      const last = await this.prisma.job.findFirst({ where: { connectionId: c.id, state: 'failed' }, orderBy: { finishedAt: 'desc' } });
      if (!last || !/^delivery\.\w+\.(reviews|review-reply)$/.test(last.kind) || !last.finishedAt || last.finishedAt < since) continue;
      const kind = kindFor(c.channel as ChannelKey, 'login');
      if (!kind) continue;
      await this.prisma.connection.update({ where: { id: c.id }, data: { status: 'connecting', error: null, challenge: Prisma.DbNull } });
      await this.jobs.enqueue(kind, {}, { connectionId: c.id, storeId: c.storeId, priority: 1, maxAttempts: 1, dedupeKey: `login:${c.id}` });
      n++;
    }
    if (n) this.logger.log(`리뷰 작업 때문에 끊긴 배달앱 연결 ${n}곳 다시 로그인`);
    return { healed: n };
  }

  async heartbeat(w: Worker, d: {
    kind?: string;
    version?: string;
    running?: number;
    concurrency?: number;
    profiles?: number | string[];
    disk?: { usedGb?: number; totalGb?: number };
    subscription?: { label?: string; limitedUntil?: string | null };
  }) {
    await this.prisma.worker.update({
      where: { id: w.id },
      data: {
        lastSeenAt: new Date(),
        kind: d.kind ?? w.kind,
        version: d.version ?? w.version,
        running: d.running ?? w.running,
        concurrency: d.concurrency ?? w.concurrency,
        profiles: Array.isArray(d.profiles) ? d.profiles.length : (d.profiles ?? w.profiles),
        disk: d.disk ? J(d.disk) : undefined,
        subscription: d.subscription ? J(d.subscription) : undefined,
      },
    });
    return { ok: true };
  }

  /** 이 맥에 배정된 연결 + 배정 안 된 연결의 일만. 비번은 로그인 작업에만 붙인다 */
  async lease(w: Worker, kinds: string[], max: number) {
    const known = kinds.filter((k) => (BROWSER_KINDS as readonly string[]).includes(k));
    void this.prisma.worker.update({ where: { id: w.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
    const out: { id: string; kind: string; params: P; attempts: number }[] = [];
    for (let guard = 0; out.length < max && guard < 3; guard++) {
      const L = await this.jobs.leaseBrowser(w.id, known, max - out.length);
      if (!L.length) break;
      for (const j of L) {
        try {
          const params = await this.paramsFor(w, j);
          if (!params) {
            await this.jobs.complete(j.id, { skipped: true });
            continue;
          }
          out.push({ id: j.id, kind: j.kind, params, attempts: j.attempts });
        } catch (e) {
          await this.jobs.fail(j.id, `준비 실패: ${(e as Error).message}`, false);
        }
      }
    }
    return out;
  }

  /** 넘겨줄 때만 붙이는 값 (비번 · 세션 · 원문). DB 의 params 에는 남기지 않는다 */
  private async paramsFor(w: Worker, j: Job): Promise<P | null> {
    const base = (j.params ?? {}) as P;
    if (!j.connectionId) {
      // POS 연동 코드 만들기: 시험할 사장님 계정을 붙인다 (없으면 건너뜀)
      if (j.kind === 'pos.build') return this.pos.buildParams(j);
      return base;
    }
    const c = await this.prisma.connection.findUnique({ where: { id: j.connectionId }, include: { store: true } });
    if (!c || c.status === 'none' || c.store.deletedAt) return null;
    const p: P = {
      ...base,
      connectionId: c.id,
      storeId: c.storeId,
      channel: c.channel,
      placeId: c.store.placeId,
      profile: profileOf(c.id),
    };
    if (c.sessionEnc && c.sessionWorkerId !== w.id) p.session = tryDecrypt(c.sessionEnc);
    // POS: 어느 연동 코드(수집기 src/pos-lite/vendors/<vendor>.ts)로 어느 사이트에 들어갈지
    if (c.channel === 'pos') {
      if (!c.posVendor || c.status === 'pending') return null;
      p.vendor = c.posVendor;
      p.site = c.siteUrl;
    }
    // 배달앱 매출 · 리뷰 · 답글: 로그인이 풀렸으면(요기요 · 배달특급은 세션 쿠키) 맥미니가 다시 로그인할 수 있게 계정을 붙인다
    // (리뷰에 안 붙이면 맥미니가 로그인을 못 해 '로그인이 풀렸어요'로 연결이 끊긴다, 2026-12-30)
    if (isLoginKind(j.kind) || isSalesKind(j.kind) || /^delivery\.\w+\.(reviews|review-reply)$/.test(j.kind)) {
      p.username = decryptField(c.usernameEnc);
      p.password = decryptField(c.passwordEnc);
      if (!p.username || !p.password) return null;
    }
    if (isReplyKind(j.kind)) {
      const it = await this.prisma.inboxItem.findUnique({ where: { id: base.itemId } });
      if (!it || it.replyStatus === 'posted') return null;
      Object.assign(p, {
        reviewId: it.id,
        externalId: it.externalId,
        body: it.replyBody,
        author: it.author,
        original: it.body.slice(0, 300),
        writtenAt: it.writtenAt.toISOString(),
      });
      if (!p.body) return null;
    }
    return p;
  }

  private async myJob(w: Worker, id: string) {
    const j = await this.jobs.mine(w.id, id);
    if (!j || j.queue !== 'browser') throw new NotFoundException('맡은 작업이 아니에요.');
    return j;
  }

  async done(w: Worker, id: string, result: Record<string, unknown>) {
    const j = await this.myJob(w, id);
    let summary: Record<string, unknown> = result;
    try {
      summary = { ...result, ...(await this.handleDone(j, result)) };
    } catch (e) {
      this.logger.warn(`결과 저장 실패 ${j.kind} ${j.id}: ${(e as Error).message}`);
      await this.jobs.fail(j.id, `결과 저장 실패: ${(e as Error).message}`, false);
      return { ok: false };
    }
    // 리뷰 · 주문 원문은 결과에 다시 남기지 않는다 (크기)
    if (Array.isArray(summary.reviews)) summary = { ...summary, reviews: (summary.reviews as unknown[]).length };
    if (Array.isArray(summary.orders)) summary = { ...summary, orders: (summary.orders as unknown[]).length };
    await this.jobs.complete(j.id, summary);
    await this.watchStreak(j).catch(() => undefined);
    return { ok: true };
  }

  /**
   * 같은 연결의 같은 수집이 FAIL_STREAK 번 연달아 최종 실패하면 운영자에게 한 번 알리고, 다시 되면 한 번 더 알린다.
   * 사이트가 자동 접속을 막는 것처럼 '다시 로그인'으로 잡히지 않는 실패도 놓치지 않게 (로그인 · 답글 작업은 사장님이 따로 알림을 받는다)
   */
  private async watchStreak(j: Job) {
    if (!j.connectionId || isLoginKind(j.kind) || isReplyKind(j.kind)) return;
    const recent = await this.prisma.job.findMany({
      where: { connectionId: j.connectionId, kind: j.kind, state: { in: ['done', 'failed'] } },
      orderBy: { finishedAt: 'desc' },
      take: FAIL_STREAK + 1,
      select: { id: true, state: true, error: true },
    });
    if (recent[0]?.id !== j.id) return;
    const alert = failStreakAlert(recent.map((x) => x.state));
    if (!alert) return;
    const c = await this.prisma.connection.findUnique({ where: { id: j.connectionId }, include: { store: { select: { name: true } } } });
    if (!c) return;
    const label = CHANNELS[c.channel as ChannelKey]?.label ?? c.channel;
    await this.notes.notifyOperators(
      alert === 'fail' ? 'collector.streak' : 'collector.recovered',
      alert === 'fail'
        ? {
            title: `${c.store.name} ${label} 수집이 계속 실패해요`,
            body: `맥미니가 ${j.kind} 를 ${FAIL_STREAK}번 연달아 못 했어요. 마지막 오류: ${(recent[0].error ?? '').slice(0, 120)}`,
            link: '/workers',
          }
        : { title: `${c.store.name} ${label} 수집이 다시 돼요`, body: `${j.kind} 가 다시 성공했어요.`, link: '/workers' },
    );
  }

  private async handleDone(j: Job, result: Record<string, unknown>): Promise<Record<string, unknown>> {
    const p = (j.params ?? {}) as P;
    const ch = channelOfKind(j.kind);
    if (isLoginKind(j.kind) && j.connectionId) {
      const c = await this.prisma.connection.update({
        where: { id: j.connectionId },
        data: { status: 'connected', error: null, challenge: Prisma.DbNull, nextCollectAt: new Date() },
        include: { store: true },
      });
      // 배달앱 · POS: 3년치 채우기 + 10분마다 실시간 매출 (리뷰는 아직)
      if (SALES_CHANNELS.includes(c.channel as ChannelKey)) {
        await this.sales.start(c);
        // 배달앱 리뷰: 연결되면 지난 리뷰부터 (since 없음 = 사이트가 주는 만큼 전부)
        if (hasDeliveryReviews(c.channel)) {
          const k = kindFor(c.channel as ChannelKey, 'reviews');
          if (k) await this.jobs.enqueue(k, { since: null }, { connectionId: c.id, storeId: c.storeId, priority: 3, dedupeKey: `reviews:${c.id}` });
        }
        return { shops: (result.shops as unknown[] | undefined)?.length ?? 0 };
      }
      // 네이버: 그 계정이 관리하는 매장들을 매장으로 (매장 등록 화면 없이)
      const sync = c.channel === 'naver' ? await this.places.sync(c, parsePlaces(result)) : null;
      // 연결되면 바로 리뷰를 읽는다
      const k = kindFor(c.channel as ChannelKey, 'reviews');
      if (k)
        for (const id of sync?.touched ?? [c.id]) {
          const cc = id === c.id ? c : await this.prisma.connection.findUnique({ where: { id } });
          if (cc)
            await this.jobs.enqueue(k, { since: null }, { connectionId: cc.id, storeId: cc.storeId, priority: 3, dedupeKey: `reviews:${cc.id}` });
        }
      return sync ? { places: (result.places as unknown[] | undefined)?.length ?? 0, created: sync.created, skipped: sync.skipped } : {};
    }
    if (isSalesKind(j.kind)) return this.sales.handleDone(j, result);
    if (j.kind === 'pos.build') return this.pos.buildDone(j, result);
    if (isReviewsKind(j.kind)) {
      const storeId = (p.storeId as string | undefined) ?? j.storeId;
      if (!storeId || !ch) return {};
      const n = await this.saveReviews(storeId, ch, parseReviews(result));
      if (j.connectionId)
        await this.prisma.connection.update({
          where: { id: j.connectionId },
          data: { lastSyncAt: new Date(), error: null },
        });
      const ai = await this.planner.afterCollect(storeId);
      return { saved: n, ai };
    }
    if (j.kind === 'naver.place-stats') {
      const storeId = (p.storeId as string | undefined) ?? j.storeId;
      if (!storeId) return {};
      const s = parsePlaceStats(result);
      const date = dbDate(kstDate());
      await this.prisma.metricDaily.upsert({
        where: { storeId_channel_date: { storeId, channel: 'naver', date } },
        create: { storeId, channel: 'naver', date, ...s },
        update: s,
      });
      return {};
    }
    if (isReplyKind(j.kind)) {
      const at = typeof result.postedAt === 'string' ? new Date(result.postedAt) : new Date();
      await this.prisma.inboxItem.update({
        where: { id: p.itemId },
        data: { replyStatus: 'posted', replyAt: Number.isFinite(at.getTime()) ? at : new Date(), replyError: null },
      });
      return {};
    }
    return {};
  }

  /** 새 리뷰만 넣는다 (매장 · 채널 · externalId 로 중복 제거). 밖에서 이미 답한 리뷰는 답글 상태를 맞춘다 */
  async saveReviews(storeId: string, ch: ChannelKey, rows: ReturnType<typeof parseReviews>) {
    if (!rows.length) return 0;
    const have = await this.prisma.inboxItem.findMany({
      where: { storeId, channel: ch, externalId: { in: rows.map((r) => r.externalId) } },
      select: { id: true, externalId: true, replyStatus: true },
    });
    const byExt = new Map(have.map((h) => [h.externalId, h]));
    const fresh = rows.filter((r) => !byExt.has(r.externalId));
    if (fresh.length)
      await this.prisma.inboxItem.createMany({
        data: fresh.map((r) => ({
          storeId,
          channel: ch,
          kind: 'review',
          externalId: r.externalId,
          author: r.author,
          rating: r.rating,
          body: r.body,
          photos: r.photos,
          tags: r.tags,
          visitCount: r.visitCount,
          writtenAt: r.writtenAt,
          url: r.url,
          ...(r.reply ? { replyStatus: 'posted' as const, replyBody: r.reply, replyAt: r.replyAt ?? r.writtenAt } : {}),
        })),
        skipDuplicates: true,
      });
    for (const r of rows) {
      const h = byExt.get(r.externalId);
      if (h && r.reply && h.replyStatus !== 'posted')
        await this.prisma.inboxItem.update({
          where: { id: h.id },
          data: { replyStatus: 'posted', replyBody: r.reply, replyAt: r.replyAt ?? new Date(), replyError: null },
        });
    }
    // 불만 리뷰 알림: 별점 3점 이하 (AI 부정 판정은 분류가 끝난 뒤 따로)
    const bad = fresh.filter((r) => !r.reply && r.rating != null && r.rating <= 3 && Date.now() - r.writtenAt.getTime() < 3 * 86_400_000);
    if (bad.length) {
      const s = await this.prisma.store.findUnique({ where: { id: storeId } });
      const sub = s ? await this.prisma.subscription.findUnique({ where: { userId: s.ownerId } }) : null;
      if (s && effectivePlan(sub).badReviewAlert)
        await this.notes.notify(s.ownerId, 'review.bad', {
          title: `${CHANNELS[ch].short} 별점 ${bad[0].rating}점 리뷰`,
          body: `${s.name}: ${bad[0].body.slice(0, 80)}`,
          link: '/inbox?sentiment=neg',
        });
    }
    return fresh.length;
  }

  async fail(w: Worker, id: string, d: { error: string; retry?: boolean; needsLogin?: boolean; screenshot?: string }) {
    const j = await this.myJob(w, id);
    const shot = d.screenshot
      ? d.screenshot.startsWith('data:')
        ? await this.storage.putDataUrl(`screenshots/${j.id}`, d.screenshot)
        : d.screenshot.slice(0, 500)
      : null;
    // 로그인이 풀렸거나 답글 등록 버튼을 누른 뒤의 실패는 다시 하지 않는다 (중복 답글 방지).
    // 로그인 작업은 사장님이 화면에서 기다리니 다시 시도하지 않고 바로 실패를 알린다
    const retry = (d.retry ?? true) && !d.needsLogin && !isReplyKind(j.kind) && !isLoginKind(j.kind);
    const final = await this.jobs.fail(j.id, d.error, retry, { screenshot: shot });
    const p = (j.params ?? {}) as P;
    if (final && j.kind === 'pos.build') await this.pos.buildFailed(j, d.error);
    if (final) await this.watchStreak(j).catch(() => undefined);
    if (j.connectionId && (d.needsLogin || (final && isLoginKind(j.kind)))) {
      const c = await this.prisma.connection.update({
        where: { id: j.connectionId },
        data: {
          status: d.needsLogin ? 'needs_login' : 'error',
          error: d.error.slice(0, 300),
          challenge: Prisma.DbNull,
        },
      });
      const label = CHANNELS[c.channel as ChannelKey]?.label ?? c.channel;
      await this.notes.notifyStoreOwner(c.storeId, isLoginKind(j.kind) ? 'connection.failed' : 'connection.lost', {
        title: isLoginKind(j.kind) ? `${label} 로그인에 실패했어요` : `${label} 다시 연결이 필요해요`,
        body: isLoginKind(j.kind) ? d.error.slice(0, 120) : d.needsLogin ? '로그인이 풀렸어요. 앱에서 다시 연결해 주세요.' : `연결하지 못했어요: ${d.error.slice(0, 80)}`,
        link: '/settings/connections',
      });
    }
    if (final && isReplyKind(j.kind) && p.itemId)
      await this.prisma.inboxItem.update({
        where: { id: p.itemId },
        data: { replyStatus: 'failed', replyError: d.error.slice(0, 300) },
      });
    return { ok: true };
  }

  async session(w: Worker, id: string, connectionId: string, state: unknown) {
    const j = await this.myJob(w, id);
    if (j.connectionId !== connectionId) throw new BadRequestException('이 작업의 연결이 아니에요.');
    const s = typeof state === 'string' ? state : JSON.stringify(state ?? null);
    if (s.length > 4_000_000) throw new BadRequestException('세션이 너무 커요.');
    await this.prisma.connection.update({
      where: { id: connectionId },
      data: { sessionEnc: encryptField(s), sessionWorkerId: w.id },
    });
    return { ok: true };
  }

  /** 맥: 추가 인증을 만났다 → 사장님 앱으로 */
  async postChallenge(w: Worker, id: string, d: { type: 'approve' | 'code' | 'captcha'; image?: string; message?: string }) {
    const j = await this.myJob(w, id);
    if (!j.connectionId) throw new BadRequestException('연결이 없는 작업이에요.');
    const expiresAt = new Date(Date.now() + CHALLENGE_MS).toISOString();
    const message =
      d.message ??
      (d.type === 'approve'
        ? '휴대폰 앱에서 로그인을 승인해 주세요.'
        : d.type === 'code'
          ? '문자로 받은 인증번호를 넣어 주세요.'
          : '그림에 보이는 글자를 넣어 주세요.');
    const ch = { type: d.type, image: d.image ?? null, message, expiresAt };
    await this.prisma.job.update({
      where: { id },
      data: {
        state: 'challenge',
        challenge: J({ ...ch, answer: null, answeredAt: null }),
        leaseUntil: new Date(Date.now() + CHALLENGE_MS + 120_000),
      },
    });
    const c = await this.prisma.connection.update({
      where: { id: j.connectionId },
      data: { status: 'challenge', challenge: J(ch) },
    });
    await this.notes.notifyStoreOwner(c.storeId, 'connection.challenge', {
      title: `${CHANNELS[c.channel as ChannelKey]?.label ?? c.channel} 추가 인증이 필요해요`,
      body: message,
      link: `/settings/connections/${c.id}`,
    });
    return { ok: true, expiresAt };
  }

  /** 맥: 사장님 답 받아 가기 (3초마다, 4분까지) */
  async getChallenge(w: Worker, id: string) {
    const j = await this.prisma.job.findUnique({ where: { id } });
    if (!j || j.workerId !== w.id) throw new NotFoundException('맡은 작업이 아니에요.');
    const ch = (j.challenge ?? null) as { answer?: string | null; expiresAt?: string } | null;
    const expired = !!ch?.expiresAt && Date.parse(ch.expiresAt) < Date.now();
    const canceled = !['leased', 'challenge'].includes(j.state) || expired;
    const answer = ch?.answer ?? null;
    if (answer != null && j.state === 'challenge')
      await this.prisma.job.update({
        where: { id },
        data: { state: 'leased', leaseUntil: new Date(Date.now() + 600_000) },
      });
    if (expired && j.connectionId && j.state === 'challenge')
      await this.prisma.connection.updateMany({
        where: { id: j.connectionId, status: 'challenge' },
        data: { status: 'error', error: '추가 인증 시간이 지났어요. 다시 연결해 주세요.', challenge: Prisma.DbNull },
      });
    return { answer, canceled };
  }
}
