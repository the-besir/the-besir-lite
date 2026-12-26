import { CHANNELS, josa, type ChannelKey, type SalesInsight, type SalesInsights } from '@lite/shared';
import { addDays } from './plan';

/**
 * 매출 대시보드 계산 (DB 없이 시험할 수 있게 순수 함수).
 * 일별 합계(SalesDaily)로 기간 비교 · 요일, 주문(SalesOrder)으로 오늘 · 시간대 · 메뉴 · 배달앱별 수수료를 낸다.
 * '최근 30일'은 오늘을 넣은 30일, 그 전 30일과 비교한다.
 */

export interface DailyIn {
  date: string;
  channel: string;
  orders: number;
  amount: number;
}

export interface OrderIn {
  channel: string;
  /** 'YYYY-MM-DD' 한국 날짜 */
  date: string;
  orderedAt: number;
  status: string;
  service: string;
  payAmount: number;
  fee: number | null;
  deliveryCost: number | null;
  settleAmount: number | null;
  items: unknown;
}

export interface InsightsIn {
  today: string;
  now: number;
  daily: DailyIn[];
  /** today-29 ~ today 의 주문 */
  orders: OrderIn[];
  /** 오늘 이후 입금 예정 (날짜별 합) */
  upcoming: { date: string; amount: number }[];
  sync: SalesInsights['sync'];
}

const KST = 9 * 3600_000;
const DOW = '일월화수목금토';
const sold = (o: OrderIn) => o.status !== 'cancelled';
const pct = (cur: number, prev: number) => (prev > 0 ? ((cur - prev) / prev) * 100 : null);
const dowOf = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();

/** 문장용 금액: 1만원 이상은 '만원' (소수 첫째 자리까지) */
export function won(v: number) {
  if (Math.abs(v) < 10_000) return `${Math.round(v).toLocaleString('ko-KR')}원`;
  const man = Math.round(v / 1000) / 10;
  return `${man.toLocaleString('ko-KR', { maximumFractionDigits: man >= 100 ? 0 : 1 })}만원`;
}

const sumDaily = (rows: DailyIn[], from: string, to: string) =>
  rows.reduce((a, r) => (r.date >= from && r.date <= to ? { amount: a.amount + r.amount, orders: a.orders + r.orders } : a), { amount: 0, orders: 0 });

export function buildInsights(x: InsightsIn): SalesInsights {
  const { today, now } = x;
  const from30 = addDays(today, -29);
  const prev30 = { from: addDays(today, -59), to: addDays(today, -30) };

  // 오늘 지금까지 · 지난주 같은 요일 같은 시각까지 (진행 중 주문도 넣는다)
  const weekAgo = addDays(today, -7);
  const cut = now - 7 * 86_400_000;
  const todayP = { amount: 0, orders: 0 };
  const lastWeek = { amount: 0, orders: 0 };
  for (const o of x.orders) {
    if (!sold(o)) continue;
    if (o.date === today) {
      todayP.amount += o.payAmount;
      todayP.orders++;
    } else if (o.date === weekAgo && o.orderedAt <= cut) {
      lastWeek.amount += o.payAmount;
      lastWeek.orders++;
    }
  }

  // 이번 달 1일 ~ 오늘 · 지난달 같은 기간 (지난달이 짧으면 말일까지)
  const mFrom = `${today.slice(0, 7)}-01`;
  const pmFrom = addDays(mFrom, -1).slice(0, 7) + '-01';
  const pmEnd = addDays(mFrom, -1);
  const sameDay = `${pmFrom.slice(0, 8)}${today.slice(8)}`;
  const pmTo = sameDay > pmEnd ? pmEnd : sameDay;
  const month = { ...sumDaily(x.daily, mFrom, today), from: mFrom, to: today, prev: sumDaily(x.daily, pmFrom, pmTo) };

  const cur30 = sumDaily(x.daily, from30, today);
  const p30 = sumDaily(x.daily, prev30.from, prev30.to);
  const last30 = {
    ...cur30,
    from: from30,
    to: today,
    prev: p30,
    avgOrder: cur30.orders ? Math.round(cur30.amount / cur30.orders) : null,
    prevAvgOrder: p30.orders ? Math.round(p30.amount / p30.orders) : null,
  };

  // 날짜별 (오늘 포함 30일)
  const byDate = new Map<string, SalesInsights['days'][number]>();
  for (let i = 29; i >= 0; i--) {
    const d = addDays(today, -i);
    byDate.set(d, { date: d, amount: 0, orders: 0, byChannel: {} });
  }
  for (const r of x.daily) {
    const d = byDate.get(r.date);
    if (!d) continue;
    d.amount += r.amount;
    d.orders += r.orders;
    const ch = r.channel as ChannelKey;
    d.byChannel[ch] = (d.byChannel[ch] ?? 0) + r.amount;
  }

  // 요일별 하루 평균: 최근 8주 중 매출이 있는 날만 (가게 쉰 날 · 아직 안 채운 날은 빼고)
  const dayTotal = new Map<string, number>();
  for (const r of x.daily) {
    if (r.date < addDays(today, -56) || r.date >= today) continue;
    dayTotal.set(r.date, (dayTotal.get(r.date) ?? 0) + r.amount);
  }
  const wk = Array.from({ length: 7 }, (_, dow) => ({ dow, sum: 0, days: 0 }));
  for (const [d, v] of dayTotal) {
    if (v <= 0) continue;
    const w = wk[dowOf(d)];
    w.sum += v;
    w.days++;
  }
  const weekdays = wk.map((w) => ({ dow: w.dow, avg: w.days ? Math.round(w.sum / w.days) : 0, days: w.days }));

  // 시간대 · 메뉴 · 배달앱별 · 배달/포장 · 취소 (주문으로)
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, amount: 0 }));
  const menus = new Map<string, { name: string; qty: number; amount: number }>();
  const chs = new Map<string, { amount: number; orders: number; fee: number; deliveryCost: number; settle: number; feeBase: number }>();
  const service = { delivery: 0, takeout: 0, eatin: 0 };
  const cancel = { count: 0, amount: 0 };
  let soldCount = 0;
  for (const o of x.orders) {
    if (o.date < from30 || o.date > today) continue;
    if (!sold(o)) {
      cancel.count++;
      cancel.amount += o.payAmount;
      continue;
    }
    soldCount++;
    // 시간대는 오늘을 뺀 다 찬 날로
    if (o.date < today && o.date >= addDays(today, -28)) {
      const h = new Date(o.orderedAt + KST).getUTCHours();
      hours[h].orders++;
      hours[h].amount += o.payAmount;
    }
    if (o.service === 'delivery' || o.service === 'takeout' || o.service === 'eatin') service[o.service] += o.payAmount;
    const c = chs.get(o.channel) ?? { amount: 0, orders: 0, fee: 0, deliveryCost: 0, settle: 0, feeBase: 0 };
    c.amount += o.payAmount;
    c.orders++;
    if (o.fee != null) {
      c.fee += o.fee;
      c.deliveryCost += o.deliveryCost ?? 0;
      c.feeBase += o.payAmount;
    }
    if (o.settleAmount != null) c.settle += o.settleAmount;
    chs.set(o.channel, c);
    for (const it of Array.isArray(o.items) ? (o.items as { name?: unknown; qty?: unknown; amount?: unknown }[]) : []) {
      const name = typeof it?.name === 'string' ? it.name.trim() : '';
      if (!name) continue;
      const m = menus.get(name) ?? { name, qty: 0, amount: 0 };
      m.qty += typeof it.qty === 'number' ? it.qty : 1;
      m.amount += typeof it.amount === 'number' ? it.amount : 0;
      menus.set(name, m);
    }
  }
  const channels = [...chs.entries()]
    .map(([channel, c]) => ({
      channel: channel as ChannelKey,
      label: CHANNELS[channel as ChannelKey]?.short ?? channel,
      amount: c.amount,
      orders: c.orders,
      fee: c.fee,
      deliveryCost: c.deliveryCost,
      settle: c.settle,
      feeRate: c.feeBase > 0 ? (c.fee + c.deliveryCost) / c.feeBase : null,
    }))
    .sort((a, b) => b.amount - a.amount);
  const topMenus = [...menus.values()].sort((a, b) => b.qty - a.qty || b.amount - a.amount).slice(0, 5);
  const cancelOut = { ...cancel, rate: cancel.count + soldCount ? cancel.count / (cancel.count + soldCount) : 0 };

  const upcoming = [...x.upcoming].filter((u) => u.date >= today && u.amount > 0).sort((a, b) => a.date.localeCompare(b.date));
  const settle = { total: upcoming.reduce((a, u) => a + u.amount, 0), next: upcoming[0] ?? null };

  const out: SalesInsights = {
    sync: x.sync,
    hasData: x.daily.some((r) => r.orders > 0) || x.orders.length > 0,
    today: { ...todayP, date: today, lastWeek },
    month,
    last30,
    days: [...byDate.values()],
    channels,
    weekdays,
    hours,
    menus: topMenus,
    service,
    cancel: cancelOut,
    settle,
    insights: [],
  };
  out.insights = sentences(out, today);
  return out;
}

/** 숫자를 사장님이 읽는 한 줄로. 비교할 값이 없거나 차이가 작으면 말하지 않는다 */
export function sentences(s: SalesInsights, today: string): SalesInsight[] {
  const L: SalesInsight[] = [];
  if (!s.hasData) return L;

  const mp = pct(s.month.amount, s.month.prev.amount);
  if (mp != null && s.month.prev.amount >= 100_000) {
    const day = Number(today.slice(8));
    if (Math.abs(mp) >= 3)
      L.push({
        kind: 'month',
        tone: mp > 0 ? 'good' : 'bad',
        text: `이번 달 매출(${day}일까지 ${won(s.month.amount)})이 지난달 같은 기간보다 ${Math.abs(Math.round(mp))}% ${mp > 0 ? '늘었어요' : '줄었어요'}`,
      });
    else L.push({ kind: 'month', tone: 'info', text: `이번 달 매출은 ${day}일까지 ${won(s.month.amount)}로 지난달 같은 기간과 비슷해요` });
  }

  const tp = pct(s.today.amount, s.today.lastWeek.amount);
  if (tp != null && s.today.lastWeek.orders >= 3 && Math.abs(tp) >= 10) {
    L.push({
      kind: 'today',
      tone: tp > 0 ? 'good' : 'bad',
      text: `오늘은 지난주 ${DOW[dowOf(today)]}요일 이 시간보다 ${won(Math.abs(s.today.amount - s.today.lastWeek.amount))} ${tp > 0 ? '더 팔았어요' : '덜 팔았어요'}`,
    });
  }

  if (s.settle.next) {
    const [, m, d] = s.settle.next.date.split('-').map(Number);
    const when = s.settle.next.date === today ? '오늘' : `${m}월 ${d}일`;
    L.push({ kind: 'settle', tone: 'info', text: `${when} 배달앱 정산 ${won(s.settle.next.amount)}이 들어올 예정이에요` });
  }

  const full = s.weekdays.filter((w) => w.days >= 2);
  if (full.length >= 5) {
    const best = full.reduce((a, b) => (b.avg > a.avg ? b : a));
    const worst = full.reduce((a, b) => (b.avg < a.avg ? b : a));
    if (best.avg > 0 && worst.avg > 0 && best.avg / worst.avg >= 1.15)
      L.push({
        kind: 'weekday',
        tone: 'info',
        text: `${DOW[best.dow]}요일 매출이 하루 평균 ${won(best.avg)}로 가장 높고, ${DOW[worst.dow]}요일(${won(worst.avg)})이 가장 낮아요`,
      });
  }

  const totalH = s.hours.reduce((a, h) => a + h.orders, 0);
  if (totalH >= 20) {
    let bestH = 0;
    let bestN = -1;
    for (let h = 0; h < 24; h++) {
      const n = s.hours[h].orders + s.hours[(h + 1) % 24].orders;
      if (n > bestN) {
        bestN = n;
        bestH = h;
      }
    }
    L.push({ kind: 'hour', tone: 'info', text: `주문의 ${Math.round((bestN / totalH) * 100)}%가 ${bestH}시 ~ ${(bestH + 2) % 24}시에 몰려요` });
  }

  const rated = s.channels.filter((c) => c.feeRate != null && c.orders >= 5);
  if (rated.length) {
    const top = rated.reduce((a, b) => (b.feeRate! > a.feeRate! ? b : a));
    const r = Math.round(top.feeRate! * 100);
    L.push({
      kind: 'fee',
      tone: r >= 30 ? 'bad' : 'info',
      text:
        rated.length > 1
          ? `${josa(top.label, '은/는')} 수수료 · 배달비가 매출의 ${r}%로 배달앱 중 가장 커요`
          : `${top.label} 수수료 · 배달비는 매출의 ${r}%예요`,
    });
  }

  if (s.menus[0] && s.menus[0].qty >= 5) L.push({ kind: 'menu', tone: 'info', text: `최근 30일 가장 많이 팔린 메뉴는 ${s.menus[0].name}(${s.menus[0].qty.toLocaleString('ko-KR')}개)예요` });

  const ap = s.last30.avgOrder != null && s.last30.prevAvgOrder != null ? pct(s.last30.avgOrder, s.last30.prevAvgOrder) : null;
  if (ap != null && Math.abs(ap) >= 5)
    L.push({
      kind: 'avg',
      tone: ap > 0 ? 'good' : 'bad',
      text: `주문 한 건 평균이 ${won(s.last30.avgOrder!)}로 그 전 30일보다 ${Math.abs(Math.round(ap))}% ${ap > 0 ? '올랐어요' : '내렸어요'}`,
    });

  if (s.cancel.count >= 3 && s.cancel.rate >= 0.03)
    L.push({ kind: 'cancel', tone: 'bad', text: `최근 30일 취소가 ${s.cancel.count}건(${won(s.cancel.amount)}), 주문의 ${Math.round(s.cancel.rate * 1000) / 10}%예요` });

  return L;
}
