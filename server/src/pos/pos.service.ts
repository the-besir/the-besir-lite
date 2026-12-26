import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { maskId, type AdminPosVendor, type PosVendorOption, type PosVendorStatus } from '@lite/shared';
import { Prisma, type Connection, type Job, type PosVendor } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types';
import { StoreAccess } from '../auth/store-access';
import { allowsChannel, channelBlockedReason } from '../billing/limits';
import { decryptField, encryptField } from '../common/crypto';
import { AccountService } from '../core/account.service';
import { AuditService } from '../core/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { toConnection } from '../views/views';

/**
 * 사장님이 넣은 주소 → 정리한 주소 · 호스트. http(s) 만, 사내망 · IP 주소는 받지 않는다
 * (맥미니가 이 주소를 브라우저로 연다)
 */
export function normalizeSite(raw: string): { url: string; host: string } {
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new BadRequestException('접속 사이트 주소가 맞지 않아요. 예: https://pos.example.co.kr');
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || /^(localhost|.*\.local|.*\.internal)$/.test(host))
    throw new BadRequestException('접속 사이트 주소가 맞지 않아요. 예: https://pos.example.co.kr');
  u.hash = '';
  return { url: u.toString(), host };
}

/** 호스트 → 연동 파일 이름 후보 (pos.example.co.kr → example) */
export function keyFromHost(host: string): string {
  const parts = host.split('.').filter((p) => !['www', 'pos', 'm', 'admin', 'co', 'or', 'ne', 'go', 'kr', 'com', 'net', 'biz', 'io'].includes(p));
  const base = (parts.sort((a, b) => b.length - a.length)[0] ?? host).replace(/[^a-z0-9]/g, '').slice(0, 30);
  return base || 'pos';
}

/** 같은 POS 사의 다른 주소인지 (호스트 끝이 같으면: kis.okpos.co.kr · nice.okpos.co.kr) */
export const sameSite = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`) || root(a) === root(b);
const root = (h: string) => {
  const p = h.split('.');
  // co.kr · or.kr 같은 두 칸 끝
  const n = p.length >= 3 && p[p.length - 1].length === 2 && p[p.length - 2].length <= 3 ? 3 : 2;
  return p.slice(-n).join('.');
};

const STATUSES: PosVendorStatus[] = ['requested', 'building', 'ready', 'failed'];
const statusOf = (s: string): PosVendorStatus => (STATUSES.includes(s as PosVendorStatus) ? (s as PosVendorStatus) : 'requested');

type P = Record<string, unknown>;

/**
 * POS 매출 연결 (더비서 라이트).
 * - 연동 코드가 있는 POS(PosVendor.status = ready): 아이디 · 비번 저장 → pos.login → 연결되면 3년치 채우기 + 10분마다 (SalesService)
 * - 처음 보는 POS: PosVendor 신청을 만들고 연결은 pending. 맥미니 builder 가 pos.build 로 연동 코드를 만들어
 *   수집기 레포에 올리고 수집기를 다시 띄운 뒤 done 을 보내면, 그 POS 를 기다리던 연결마다 pos.login 을 쌓는다
 */
@Injectable()
export class PosService {
  private readonly logger = new Logger(PosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccess,
    private readonly account: AccountService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    private readonly notes: NotificationsService,
  ) {}

  /** 앱: 고를 수 있는 POS (연동 코드가 있는 것) */
  async options(): Promise<PosVendorOption[]> {
    const L = await this.prisma.posVendor.findMany({ where: { status: 'ready' }, orderBy: { name: 'asc' } });
    return L.map((v) => ({ key: v.key, name: v.name, loginUrl: v.loginUrl }));
  }

  /** 사장님: POS 연결 (아이디 · 비번 · 접속 사이트, POS 를 골랐으면 vendor, 목록에 없으면 vendorName) */
  async connect(u: AuthUser, storeId: string, d: { username: string; password: string; siteUrl: string; vendor?: string; vendorName?: string }) {
    const store = await this.access.store(u, storeId);
    const plan = await this.account.setupPlan(store.ownerId);
    if (!allowsChannel(plan, 'pos', true)) throw new ForbiddenException(channelBlockedReason(plan, 'pos'));
    const site = normalizeSite(d.siteUrl);
    const username = d.username.trim();
    if (!username || !d.password) throw new BadRequestException('아이디 · 비밀번호를 넣어 주세요.');

    let vendor = d.vendor ? await this.prisma.posVendor.findUnique({ where: { key: d.vendor } }) : null;
    // 고른 POS 와 주소가 다르면(같은 회사의 다른 주소가 아니면) 주소로 다시 찾는다
    if (vendor && vendor.hosts.length && !vendor.hosts.some((h) => sameSite(h, site.host))) vendor = null;
    if (!vendor) vendor = await this.byHost(site.host);
    if (!vendor) vendor = await this.request(site, d.vendorName?.trim() || null);

    const ready = vendor.status === 'ready';
    const data = {
      status: ready ? ('connecting' as const) : ('pending' as const),
      account: maskId(username),
      usernameEnc: encryptField(username),
      passwordEnc: encryptField(d.password),
      posVendor: vendor.key,
      siteUrl: site.url,
      error: null,
      challenge: Prisma.DbNull,
    };
    const c = await this.prisma.connection.upsert({
      where: { storeId_channel: { storeId, channel: 'pos' } },
      create: { storeId, channel: 'pos', ...data },
      update: data,
    });
    await this.jobs.cancelForConnection(c.id);
    if (ready) await this.enqueueLogin(c);
    else await this.startBuild(vendor, c.id);
    await this.audit.log({
      actorId: u.id,
      action: 'connection.connect',
      target: 'Connection',
      targetId: c.id,
      diff: { channel: 'pos', vendor: vendor.key, host: site.host, ready },
    });
    return toConnection(c);
  }

  private async byHost(host: string) {
    const L = await this.prisma.posVendor.findMany();
    return L.find((v) => v.hosts.includes(host)) ?? L.find((v) => v.hosts.some((h) => sameSite(h, host))) ?? null;
  }

  /** 처음 보는 POS: 신청을 만든다 (이름은 사장님이 쓴 것, 없으면 호스트) */
  private async request(site: { url: string; host: string }, name: string | null): Promise<PosVendor> {
    const base = keyFromHost(site.host);
    let key = base;
    for (let i = 2; await this.prisma.posVendor.findUnique({ where: { key } }); i++) key = `${base}-${i}`;
    const v = await this.prisma.posVendor.create({
      data: { key, name: (name ?? site.host).slice(0, 60), hosts: [site.host], loginUrl: site.url, status: 'requested' },
    });
    await this.audit.log({ actorId: null, action: 'pos.request', target: 'PosVendor', targetId: v.key, diff: { host: site.host, name } });
    return v;
  }

  private enqueueLogin(c: Pick<Connection, 'id' | 'storeId'>) {
    return this.jobs.enqueue('pos.login', {}, { connectionId: c.id, storeId: c.storeId, priority: 1, maxAttempts: 1, dedupeKey: `login:${c.id}` });
  }

  /**
   * 맥미니 builder 에 연동 코드 만들기를 맡긴다 (POS 하나에 하나만).
   * 작업에는 connectionId 를 붙이지 않는다: 그 연결이 끊겨도 같은 POS 를 기다리는 다른 연결의 계정으로 이어서 만든다
   */
  private async startBuild(v: PosVendor, connectionId?: string, force = false) {
    if (v.status === 'ready') return null;
    if (v.status === 'failed' && !force) return null;
    const j = await this.jobs.enqueue(
      'pos.build',
      { vendor: v.key, name: v.name, siteUrl: v.loginUrl, hosts: v.hosts, connectionId: connectionId ?? null },
      { priority: 7, maxAttempts: 1, dedupeKey: `pos-build:${v.key}` },
    );
    await this.prisma.posVendor.update({ where: { key: v.key }, data: { status: 'building', buildJobId: j.id, ...(force ? { note: null } : {}) } });
    return j;
  }

  // ───────── 맥미니

  /**
   * pos.build 를 넘겨줄 때 붙일 계정: 작업에 적힌 연결, 끊겼으면 같은 POS 를 기다리는 다른 연결.
   * 시험할 계정이 하나도 없으면 null (작업을 건너뛴다)
   */
  async buildParams(j: Job): Promise<P | null> {
    const p = (j.params ?? {}) as P;
    const key = typeof p.vendor === 'string' ? p.vendor : '';
    const v = key ? await this.prisma.posVendor.findUnique({ where: { key } }) : null;
    if (!v || v.status === 'ready') return null;
    const L = await this.prisma.connection.findMany({
      where: { channel: 'pos', posVendor: key, status: { not: 'none' }, usernameEnc: { not: null }, store: { deletedAt: null } },
      orderBy: { updatedAt: 'desc' },
    });
    const c = L.find((x) => x.id === p.connectionId) ?? L[0];
    if (!c) return null;
    const username = decryptField(c.usernameEnc);
    const password = decryptField(c.passwordEnc);
    if (!username || !password) return null;
    return { ...p, vendor: v.key, name: v.name, hosts: v.hosts, siteUrl: c.siteUrl ?? v.loginUrl, connectionId: c.id, username, password };
  }

  /**
   * builder 결과 { vendor, name?, hosts?, loginUrl?, commit?, summary? }: 연동 코드가 수집기에 올라갔고 수집기도 다시 떴다.
   * POS 를 ready 로 바꾸고 기다리던 연결마다 로그인 작업을 쌓는다
   */
  async buildDone(j: Job, r: Record<string, unknown>) {
    const p = (j.params ?? {}) as P;
    const key = String(p.vendor ?? '');
    const v = await this.prisma.posVendor.findUnique({ where: { key } });
    if (!v) return { skipped: 'vendor' };
    const hosts = [
      ...new Set([...v.hosts, ...(Array.isArray(r.hosts) ? r.hosts : []).filter((h): h is string => typeof h === 'string' && /^[a-z0-9.-]+$/i.test(h)).map((h) => h.toLowerCase())]),
    ];
    const name = typeof r.name === 'string' && r.name.trim() && v.name.includes('.') ? r.name.trim().slice(0, 60) : v.name;
    await this.prisma.posVendor.update({
      where: { key },
      data: {
        status: 'ready',
        name,
        hosts,
        loginUrl: typeof r.loginUrl === 'string' && /^https?:\/\//.test(r.loginUrl) ? r.loginUrl.slice(0, 300) : v.loginUrl,
        note: typeof r.summary === 'string' ? r.summary.slice(0, 2000) : null,
        commit: typeof r.commit === 'string' ? r.commit.slice(0, 60) : null,
        builtAt: new Date(),
      },
    });
    const waiting = await this.prisma.connection.findMany({ where: { channel: 'pos', posVendor: key, status: 'pending' } });
    for (const c of waiting) {
      await this.prisma.connection.update({ where: { id: c.id }, data: { status: 'connecting', error: null } });
      await this.enqueueLogin(c);
      await this.notes.notifyStoreOwner(c.storeId, 'connection.pos-ready', {
        title: `${name} 연동이 준비됐어요`,
        body: '지금 로그인해서 매출을 가져오기 시작해요.',
        link: '/settings/connections',
      });
    }
    await this.audit.log({ actorId: null, action: 'pos.built', target: 'PosVendor', targetId: key, diff: { commit: r.commit ?? null, waiting: waiting.length } });
    return { vendor: key, waiting: waiting.length };
  }

  /** builder 실패: POS 를 failed 로 (운영자가 콘솔에서 다시 시킨다). 기다리는 연결은 그대로 pending, 이유만 남긴다 */
  async buildFailed(j: Job, error: string) {
    const key = String(((j.params ?? {}) as P).vendor ?? '');
    const v = await this.prisma.posVendor.findUnique({ where: { key } });
    if (!v || v.status === 'ready') return;
    await this.prisma.posVendor.update({ where: { key }, data: { status: 'failed', note: error.slice(0, 2000) } });
    await this.audit.log({ actorId: null, action: 'pos.build-failed', target: 'PosVendor', targetId: key, diff: { error: error.slice(0, 300) } });
  }

  /** 자동 개발 작업이 리스 만료 · 취소로 사라졌으면 failed 로 맞춘다 (콘솔을 열 때) */
  private async syncBuilding() {
    const L = await this.prisma.posVendor.findMany({ where: { status: 'building' } });
    for (const v of L) {
      const j = v.buildJobId ? await this.prisma.job.findUnique({ where: { id: v.buildJobId } }) : null;
      if (!j || j.state === 'failed' || j.state === 'canceled')
        await this.prisma.posVendor.update({ where: { key: v.key }, data: { status: 'failed', note: v.note ?? j?.error ?? '자동 개발 작업이 사라졌어요' } });
    }
  }

  // ───────── 운영자

  async adminList(): Promise<AdminPosVendor[]> {
    await this.syncBuilding();
    const [L, conns] = await Promise.all([
      this.prisma.posVendor.findMany({ orderBy: { updatedAt: 'desc' } }),
      this.prisma.connection.findMany({
        where: { channel: 'pos', posVendor: { not: null }, status: { not: 'none' }, store: { deletedAt: null } },
        include: { store: { include: { owner: { select: { id: true, name: true } } } } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const jobs = await this.prisma.job.findMany({ where: { id: { in: L.map((v) => v.buildJobId).filter((x): x is string => !!x) } } });
    const jobOf = new Map(jobs.map((j) => [j.id, j]));
    const order: Record<PosVendorStatus, number> = { failed: 0, building: 1, requested: 2, ready: 3 };
    return L.map((v): AdminPosVendor => {
      const j = v.buildJobId ? jobOf.get(v.buildJobId) : undefined;
      return {
        key: v.key,
        name: v.name,
        hosts: v.hosts,
        loginUrl: v.loginUrl,
        status: statusOf(v.status),
        note: v.note,
        commit: v.commit,
        builtAt: v.builtAt?.toISOString() ?? null,
        createdAt: v.createdAt.toISOString(),
        updatedAt: v.updatedAt.toISOString(),
        job: j
          ? {
              id: j.id,
              state: j.state,
              attempts: j.attempts,
              error: j.error,
              startedAt: j.startedAt?.toISOString() ?? null,
              finishedAt: j.finishedAt?.toISOString() ?? null,
            }
          : null,
        requests: conns
          .filter((c) => c.posVendor === v.key)
          .map((c) => ({
            connectionId: c.id,
            storeName: c.store.name,
            ownerId: c.store.owner.id,
            ownerName: c.store.owner.name,
            siteUrl: c.siteUrl,
            account: c.account,
            status: c.status,
            createdAt: c.createdAt.toISOString(),
          })),
      };
    }).sort((a, b) => order[a.status] - order[b.status]);
  }

  /** 운영자: 자동 개발 다시 (실패 · 신청 상태). 시험할 계정이 있어야 한다 */
  async adminBuild(u: AuthUser, key: string) {
    const v = await this.prisma.posVendor.findUnique({ where: { key } });
    if (!v) throw new NotFoundException('없는 POS 예요.');
    if (v.status === 'ready') throw new BadRequestException('이미 연동된 POS 예요.');
    if (v.status === 'building') {
      const j = v.buildJobId ? await this.prisma.job.findUnique({ where: { id: v.buildJobId } }) : null;
      if (j && (j.state === 'queued' || j.state === 'leased')) throw new BadRequestException('지금 자동 개발 중이에요.');
    }
    const c = await this.prisma.connection.findFirst({ where: { channel: 'pos', posVendor: key, status: { not: 'none' }, usernameEnc: { not: null } } });
    if (!c) throw new BadRequestException('이 POS 로 연결하려는 매장이 없어요 (시험할 계정이 필요해요).');
    const j = await this.startBuild(v, c.id, true);
    await this.audit.log({ actorId: u.id, action: 'pos.build', target: 'PosVendor', targetId: key, diff: { job: j?.id ?? null } });
    return this.adminList();
  }

  /** 운영자: 이름 · 상태 고치기 (손으로 연동 코드를 올렸으면 ready, 받지 않을 POS 면 failed) */
  async adminUpdate(u: AuthUser, key: string, d: { name?: string; status?: 'ready' | 'failed'; note?: string }) {
    const v = await this.prisma.posVendor.findUnique({ where: { key } });
    if (!v) throw new NotFoundException('없는 POS 예요.');
    await this.prisma.posVendor.update({
      where: { key },
      data: {
        ...(d.name?.trim() ? { name: d.name.trim().slice(0, 60) } : {}),
        ...(d.status ? { status: d.status } : {}),
        ...(d.note !== undefined ? { note: d.note.slice(0, 2000) || null } : {}),
      },
    });
    if (d.status === 'ready' && v.status !== 'ready') {
      const waiting = await this.prisma.connection.findMany({ where: { channel: 'pos', posVendor: key, status: 'pending' } });
      for (const c of waiting) {
        await this.prisma.connection.update({ where: { id: c.id }, data: { status: 'connecting', error: null } });
        await this.enqueueLogin(c);
      }
    }
    await this.audit.log({ actorId: u.id, action: 'pos.update', target: 'PosVendor', targetId: key, diff: d });
    return this.adminList();
  }
}
