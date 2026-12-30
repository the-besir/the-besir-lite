import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { CHANNELS, SALES_CHANNELS, type ChannelKey } from '@lite/shared';
import { Prisma, type Connection, type Job } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types';
import { StoreAccess } from '../auth/store-access';
import { dbDate, kstDate } from '../common/kst';
import { JobsService } from '../jobs/jobs.service';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { buildInsights } from './insights';
import { parseSales, type SaleRow } from './parse';
import { addDays, afterChunk, initialState, liveDue, liveRange, nextChunk, readState, recentRange, SLOW_CHANNELS } from './plan';

/** 배달앱은 delivery.<채널>.sales, POS 는 pos.sales (POS 종류는 연결의 posVendor 로 수집기가 고른다) */
const salesKind = (ch: string) => (ch === 'pos' ? 'pos.sales' : `delivery.${ch}.sales`);
export const isSalesKind = (k: string) => k === 'pos.sales' || /^delivery\.\w+\.sales$/.test(k);

/** 우선순위: 로그인 1 · 답글 2 · 리뷰 3 · 실시간 매출 4 · 최근 다시 읽기 5 · 3년 채우기 6 */
const PRIORITY = { live: 4, recent: 5, back: 6 } as const;
type Mode = keyof typeof PRIORITY;

/**
 * 배달앱 · POS 매출 (배민 · 요기요 · 배달특급 · 쿠팡이츠 · POS): 맥미니가 사장님 사이트에서 읽어 온 주문을 저장하고 일별로 다시 계산한다.
 * 연결하면 3년치를 거꾸로 채우고, 그 뒤로는 10분마다(쿠팡이츠는 1시간마다) 어제 ~ 오늘을 다시 읽는다.
 */
/** [지금 가져오기]를 다시 누를 수 있는 간격 (매장마다) */
export const REFRESH_COOLDOWN_MS = 5 * 60_000;

@Injectable()
export class SalesService {
  private readonly logger = new Logger(SalesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly access: StoreAccess,
  ) {}

  private enqueue(c: Pick<Connection, 'id' | 'storeId' | 'channel'>, mode: Mode, range: { from: string; to: string }) {
    return this.jobs.enqueue(
      salesKind(c.channel),
      { mode, ...range },
      {
        connectionId: c.id,
        storeId: c.storeId,
        priority: PRIORITY[mode],
        // 맥미니가 밀려도 같은 연결 · 같은 종류(채우기는 같은 구간)는 하나만 쌓인다
        dedupeKey: mode === 'back' ? `sales-back:${c.id}:${range.to}` : `sales-${mode}:${c.id}`,
        // 막히기 쉬운 채널(쿠팡이츠)은 실패하면 다음 주기까지 기다린다 (1 · 4분 뒤 다시 부르면 차단이 길어진다)
        maxAttempts: SLOW_CHANNELS.has(c.channel) ? 1 : 3,
      },
    );
  }

  /** 연결(로그인)이 끝났을 때: 처음이면 채우기 상태를 만들고 바로 실시간 + 첫 채우기 */
  async start(c: Connection, now = new Date()) {
    if (!(SALES_CHANNELS as string[]).includes(c.channel)) return;
    const today = kstDate(now);
    const st = c.salesState ? readState(c.salesState, today) : initialState(today);
    if (!c.salesState) await this.prisma.connection.update({ where: { id: c.id }, data: { salesState: J(st) } });
    await this.enqueue(c, 'live', liveRange(today));
    const next = nextChunk(st, c.channel);
    if (next) await this.enqueue(c, 'back', next);
  }

  /** 10분마다: 연결된 배달앱마다 실시간 매출, 채우기가 남았으면 다음 구간 (이미 쌓여 있으면 하나로) */
  async schedule(now = new Date()) {
    const L = await this.prisma.connection.findMany({
      where: { status: 'connected', channel: { in: SALES_CHANNELS }, store: { deletedAt: null } },
      take: 2000,
    });
    const today = kstDate(now);
    let back = 0;
    for (const c of L) {
      const due = liveDue(c.channel, now);
      if (due) await this.enqueue(c, 'live', liveRange(today));
      const st = readState(c.salesState, today);
      if (!c.salesState) await this.prisma.connection.update({ where: { id: c.id }, data: { salesState: J(st) } });
      // 막히기 쉬운 채널은 채우기도 실시간 차례에만 한 구간씩
      const next = SLOW_CHANNELS.has(c.channel) && !due ? null : nextChunk(st, c.channel);
      if (next) {
        await this.enqueue(c, 'back', next);
        back++;
      }
    }
    return { live: L.length, back };
  }

  /** 매일 새벽: 지난 주 다시 읽기 (정산 · 부분 취소 반영) */
  async recheck(now = new Date()) {
    const L = await this.prisma.connection.findMany({
      where: { status: 'connected', channel: { in: SALES_CHANNELS }, store: { deletedAt: null } },
      select: { id: true, storeId: true, channel: true },
      take: 2000,
    });
    for (const c of L) await this.enqueue(c, 'recent', recentRange(kstDate(now)));
    return { connections: L.length };
  }

  /** 맥미니 결과: 주문 저장 → 일별 다시 계산 → 채우기면 다음 구간 */
  async handleDone(j: Job, result: Record<string, unknown>, now = new Date()) {
    if (!j.connectionId || !j.storeId) return {};
    const c = await this.prisma.connection.findUnique({ where: { id: j.connectionId } });
    if (!c) return {};
    const p = (j.params ?? {}) as { mode?: Mode; from?: string; to?: string };
    const { rows, beforeLimit } = parseSales(result);
    const saved = await this.save(c.storeId, c.channel, rows);
    const today = kstDate(now);
    let st = readState(c.salesState, today);
    st = { ...st, lastAt: now.toISOString(), orders: (st.orders ?? 0) + (p.mode === 'back' ? rows.length : 0) };
    // 지금 채우는 구간의 결과일 때만 앞으로 (늦게 끝난 옛 구간이 위치를 되돌리지 않게)
    if (p.mode === 'back' && p.from && p.to === st.backTo) st = afterChunk(st, { from: p.from }, beforeLimit, now);
    await this.prisma.connection.update({
      where: { id: c.id },
      data: { salesState: J(st), lastSyncAt: now, error: null },
    });
    // 채우기는 끝나자마자 다음 구간 (10분을 기다리지 않는다). 막히기 쉬운 채널은 다음 주기에 (schedule)
    if (p.mode === 'back' && !SLOW_CHANNELS.has(c.channel)) {
      const next = nextChunk(st, c.channel);
      if (next) await this.enqueue(c, 'back', next);
    }
    return {
      orders: rows.length,
      saved,
      days: new Set(rows.map((r) => r.date)).size,
      ...(st.doneAt ? { backfillDone: true } : {}),
    };
  }

  /** 주문을 넣거나 고친다 (매장 · 채널 · 주문번호로 하나). 바뀐 날짜는 일별을 다시 계산한다 */
  async save(storeId: string, channel: string, rows: SaleRow[]) {
    if (!rows.length) return 0;
    for (let i = 0; i < rows.length; i += 300) {
      const part = rows.slice(i, i + 300);
      const values = part.map(
        (
          r,
        ) => Prisma.sql`(${randomUUID()}, ${storeId}, ${channel}, ${r.externalId}, ${r.shopId}, ${r.orderedAt}, ${dbDate(r.date)}::date, ${r.status}, ${r.service},
          ${r.payMethod}, ${r.menuAmount}, ${r.discount}, ${r.deliveryTip}, ${r.payAmount}, ${r.fee}, ${r.deliveryCost}, ${r.settleAmount},
          ${r.settleDate ? dbDate(r.settleDate) : null}::date, ${JSON.stringify(r.items)}::jsonb, ${JSON.stringify(r.detail)}::jsonb, now(), now())`,
      );
      await this.prisma.$executeRaw`
        INSERT INTO "SalesOrder" ("id","storeId","channel","externalId","shopId","orderedAt","date","status","service",
          "payMethod","menuAmount","discount","deliveryTip","payAmount","fee","deliveryCost","settleAmount",
          "settleDate","items","detail","createdAt","updatedAt")
        VALUES ${Prisma.join(values)}
        ON CONFLICT ("storeId","channel","externalId") DO UPDATE SET
          "shopId" = EXCLUDED."shopId", "orderedAt" = EXCLUDED."orderedAt", "date" = EXCLUDED."date",
          "status" = EXCLUDED."status", "service" = EXCLUDED."service", "payMethod" = EXCLUDED."payMethod",
          "menuAmount" = EXCLUDED."menuAmount", "discount" = EXCLUDED."discount", "deliveryTip" = EXCLUDED."deliveryTip",
          "payAmount" = EXCLUDED."payAmount",
          -- 정산은 한 번 나오면 다음 수집에서 비어 와도 지우지 않는다
          "fee" = COALESCE(EXCLUDED."fee", "SalesOrder"."fee"),
          "deliveryCost" = COALESCE(EXCLUDED."deliveryCost", "SalesOrder"."deliveryCost"),
          "settleAmount" = COALESCE(EXCLUDED."settleAmount", "SalesOrder"."settleAmount"),
          "settleDate" = COALESCE(EXCLUDED."settleDate", "SalesOrder"."settleDate"),
          "items" = EXCLUDED."items", "detail" = EXCLUDED."detail", "updatedAt" = now()`;
    }
    await this.rebuildDaily(storeId, channel, [...new Set(rows.map((r) => r.date))]);
    return rows.length;
  }

  /** 그 날짜들의 일별 매출을 주문에서 다시 계산 */
  async rebuildDaily(storeId: string, channel: string, dates: string[]) {
    if (!dates.length) return;
    const ds = dates.map(dbDate);
    await this.prisma.$transaction([
      this.prisma.salesDaily.deleteMany({ where: { storeId, channel, date: { in: ds } } }),
      this.prisma.$executeRaw`
        INSERT INTO "SalesDaily" ("id","storeId","channel","date","orders","amount","delivery","takeout","eatin",
          "cancelled","cancelledAmount","fee","deliveryCost","settle","unsettled","updatedAt")
        SELECT gen_random_uuid()::text, "storeId", "channel", "date",
          COUNT(*) FILTER (WHERE status = 'done'),
          COALESCE(SUM("payAmount") FILTER (WHERE status = 'done'), 0),
          COALESCE(SUM("payAmount") FILTER (WHERE status = 'done' AND service = 'delivery'), 0),
          COALESCE(SUM("payAmount") FILTER (WHERE status = 'done' AND service = 'takeout'), 0),
          COALESCE(SUM("payAmount") FILTER (WHERE status = 'done' AND service = 'eatin'), 0),
          COUNT(*) FILTER (WHERE status = 'cancelled'),
          COALESCE(SUM("payAmount") FILTER (WHERE status = 'cancelled'), 0),
          COALESCE(SUM("fee") FILTER (WHERE status = 'done'), 0),
          COALESCE(SUM("deliveryCost") FILTER (WHERE status = 'done'), 0),
          COALESCE(SUM("settleAmount") FILTER (WHERE status = 'done'), 0),
          COUNT(*) FILTER (WHERE status = 'done' AND "settleAmount" IS NULL),
          now()
        FROM "SalesOrder"
        WHERE "storeId" = ${storeId} AND "channel" = ${channel} AND "date" = ANY(${ds}::date[])
        GROUP BY "storeId", "channel", "date"`,
    ]);
  }

  // ───────── 화면

  private readonly refreshedAt = new Map<string, number>();

  /**
   * [지금 가져오기]: 매장의 포스 · 배달앱 매출(어제 ~ 오늘)을 주기와 상관없이 바로 읽게 쌓는다.
   * 맥미니에 이미 쌓여 있으면 하나로 합쳐지고, 같은 매장은 5분에 한 번만 (쿠팡이츠처럼 자주 부르면 막는 곳이 있어서)
   */
  async refresh(u: AuthUser, storeId: string, now = Date.now()) {
    await this.access.store(u, storeId);
    const at = this.refreshedAt.get(storeId) ?? 0;
    const wait = at + REFRESH_COOLDOWN_MS - now;
    if (wait > 0) return { queued: 0, waitSec: Math.ceil(wait / 1000) };
    const L = await this.prisma.connection.findMany({
      where: { storeId, status: 'connected', channel: { in: SALES_CHANNELS }, store: { deletedAt: null } },
    });
    const today = kstDate(new Date(now));
    for (const c of L) await this.enqueue(c, 'live', liveRange(today));
    if (L.length) this.refreshedAt.set(storeId, now);
    return { queued: L.length, waitSec: 0 };
  }

  /** 기간 매출: 날짜 × 채널 + 채널별 합계 (배달 · 포스 나눠 보기의 바탕). 최대 1년 */
  async range(u: AuthUser, storeId: string, from?: string, to?: string) {
    await this.access.store(u, storeId);
    const today = kstDate();
    const t = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : today;
    const f = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : addDays(t, -29);
    if (f > t) throw new BadRequestException('기간이 맞지 않아요.');
    if (addDays(f, 366) < t) throw new BadRequestException('한 번에 1년까지 볼 수 있어요.');
    const rows = await this.prisma.salesDaily.findMany({
      where: { storeId, date: { gte: dbDate(f), lte: dbDate(t) } },
      orderBy: [{ date: 'asc' }, { channel: 'asc' }],
    });
    const byChannel = new Map<
      string,
      {
        channel: string;
        label: string;
        orders: number;
        amount: number;
        fee: number;
        deliveryCost: number;
        settle: number;
        cancelled: number;
      }
    >();
    for (const r of rows) {
      const cur = byChannel.get(r.channel) ?? {
        channel: r.channel,
        label: CHANNELS[r.channel as ChannelKey]?.short ?? r.channel,
        orders: 0,
        amount: 0,
        fee: 0,
        deliveryCost: 0,
        settle: 0,
        cancelled: 0,
      };
      cur.orders += r.orders;
      cur.amount += r.amount;
      cur.fee += r.fee;
      cur.deliveryCost += r.deliveryCost;
      cur.settle += r.settle;
      cur.cancelled += r.cancelled;
      byChannel.set(r.channel, cur);
    }
    const conns = await this.prisma.connection.findMany({
      where: { storeId, channel: { in: SALES_CHANNELS } },
    });
    return {
      from: f,
      to: t,
      channels: [...byChannel.values()],
      total: [...byChannel.values()].reduce(
        (a, c) => ({
          orders: a.orders + c.orders,
          amount: a.amount + c.amount,
          fee: a.fee + c.fee,
          deliveryCost: a.deliveryCost + c.deliveryCost,
          settle: a.settle + c.settle,
          cancelled: a.cancelled + c.cancelled,
        }),
        { orders: 0, amount: 0, fee: 0, deliveryCost: 0, settle: 0, cancelled: 0 },
      ),
      menus: await this.menus(storeId, f, t),
      days: rows.map((r) => ({
        date: r.date.toISOString().slice(0, 10),
        channel: r.channel,
        orders: r.orders,
        amount: r.amount,
        delivery: r.delivery,
        takeout: r.takeout,
        eatin: r.eatin,
        cancelled: r.cancelled,
        fee: r.fee,
        deliveryCost: r.deliveryCost,
        settle: r.settle,
      })),
      sync: conns.map((c) => {
        const s = readState(c.salesState, today);
        return {
          channel: c.channel,
          status: c.status,
          lastAt: s.lastAt ?? null,
          backfilledTo: s.doneAt ? s.floor : addDays(s.backTo, 1),
          done: !!s.doneAt,
        };
      }),
    };
  }

  /** 기간 안 완료 주문의 메뉴별 개수 · 금액 (많이 팔린 것 10개) */
  private async menus(storeId: string, from: string, to: string) {
    return this.prisma.$queryRaw<{ name: string; qty: number; amount: number }[]>`
      SELECT it->>'name' AS name,
             SUM(COALESCE((it->>'qty')::numeric, 1))::int AS qty,
             SUM(COALESCE((it->>'amount')::numeric, 0))::int AS amount
      FROM "SalesOrder" o, jsonb_array_elements(CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END) it
      WHERE o."storeId" = ${storeId} AND o.date BETWEEN ${dbDate(from)} AND ${dbDate(to)} AND o.status = 'done'
        AND COALESCE(it->>'name', '') <> ''
      GROUP BY 1
      ORDER BY qty DESC, amount DESC
      LIMIT 10`;
  }

  /** 홈 '어제 매출': 어제 합계와 지난주 같은 요일 대비 (%). 매출 연결이 없거나 둘 다 0 이면 null */
  async yesterday(storeId: string) {
    const y = addDays(kstDate(), -1);
    const w = addDays(y, -7);
    const rows = await this.prisma.salesDaily.groupBy({ by: ['date'], where: { storeId, date: { in: [dbDate(y), dbDate(w)] } }, _sum: { amount: true } });
    const of = (d: string) => rows.find((r) => r.date.toISOString().slice(0, 10) === d)?._sum.amount ?? 0;
    const value = of(y);
    const prev = of(w);
    if (!value && !prev) return null;
    return { value, vsLastWeek: prev > 0 ? Math.round(((value - prev) / prev) * 1000) / 10 : 0 };
  }

  /** 대시보드 매출: 오늘 · 이번 달 · 최근 30일 · 요일 · 시간대 · 메뉴 · 배달앱별 수수료 · 정산 예정 + 한 줄 인사이트 */
  async insights(u: AuthUser, storeId: string) {
    await this.access.store(u, storeId);
    const today = kstDate();
    const monthFrom = `${today.slice(0, 7)}-01`;
    const prevMonthFrom = addDays(monthFrom, -1).slice(0, 7) + '-01';
    const dailyFrom = prevMonthFrom < addDays(today, -59) ? prevMonthFrom : addDays(today, -59);
    const [daily, orders, upcoming, conns] = await Promise.all([
      this.prisma.salesDaily.findMany({
        where: { storeId, date: { gte: dbDate(dailyFrom), lte: dbDate(today) } },
        select: { date: true, channel: true, orders: true, amount: true },
      }),
      this.prisma.salesOrder.findMany({
        where: { storeId, date: { gte: dbDate(addDays(today, -29)), lte: dbDate(today) } },
        select: { channel: true, date: true, orderedAt: true, status: true, service: true, payAmount: true, fee: true, deliveryCost: true, settleAmount: true, items: true },
      }),
      this.prisma.salesOrder.groupBy({
        by: ['settleDate'],
        where: { storeId, status: 'done', settleDate: { gte: dbDate(today) }, settleAmount: { not: null } },
        _sum: { settleAmount: true },
      }),
      this.prisma.connection.findMany({ where: { storeId, channel: { in: SALES_CHANNELS } } }),
    ]);
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    return buildInsights({
      today,
      now: Date.now(),
      daily: daily.map((r) => ({ ...r, date: ymd(r.date) })),
      orders: orders.map((o) => ({ ...o, date: ymd(o.date), orderedAt: o.orderedAt.getTime() })),
      upcoming: upcoming.filter((g) => g.settleDate).map((g) => ({ date: ymd(g.settleDate!), amount: g._sum.settleAmount ?? 0 })),
      sync: conns
        .filter((c) => c.status !== 'none')
        .map((c) => {
          const s = readState(c.salesState, today);
          return {
            channel: c.channel as ChannelKey,
            status: c.status,
            lastAt: s.lastAt ?? null,
            backfilledTo: s.doneAt ? s.floor : addDays(s.backTo, 1),
            done: !!s.doneAt,
          };
        }),
    });
  }

  /** 주문 목록 (최근 것 먼저, 100건씩) */
  async orders(u: AuthUser, storeId: string, q: { date?: string; channel?: string; cursor?: string }) {
    await this.access.store(u, storeId);
    const where: Prisma.SalesOrderWhereInput = { storeId };
    if (q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date)) where.date = dbDate(q.date);
    if (q.channel) where.channel = q.channel;
    const L = await this.prisma.salesOrder.findMany({
      where,
      orderBy: [{ orderedAt: 'desc' }, { id: 'desc' }],
      take: 101,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const more = L.length > 100;
    const page = L.slice(0, 100);
    return {
      orders: page.map(({ detail: _d, storeId: _s, ...o }) => ({
        ...o,
        date: o.date.toISOString().slice(0, 10),
        settleDate: o.settleDate?.toISOString().slice(0, 10) ?? null,
      })),
      next: more ? page[page.length - 1].id : null,
    };
  }
}
