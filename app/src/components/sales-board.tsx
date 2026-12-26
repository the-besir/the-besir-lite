'use client';

/**
 * 대시보드 매출 (배달앱 사장님 사이트에서 10분마다 가져온 주문으로). 서버 GET /stores/:id/sales/insights.
 * 오늘 · 이번 달 · 객단가 · 정산 예정 → 최근 30일 막대 + 인사이트 → 배달앱별 수수료 · 요일 · 시간대 · 메뉴
 */
import { CHANNELS, ago, type ChannelKey, type SalesInsight, type SalesInsights } from '@lite/shared';
import { BarChart, Card, CardHeader, ChannelIcon, Meter, SegmentBar, Skeleton, cn } from '@lite/ui';
import { AlertTriangle, CalendarDays, Clock, Coins, Info, Receipt, ShoppingBag, TrendingDown, TrendingUp, Utensils, Wallet, XCircle } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { api } from '@/lib/api';
import { useQuery } from '@/lib/query';

const DOW = '일월화수목금토';

/** 화면용 금액: 만원 단위 (1만원 미만은 원) */
export function man(v: number) {
  if (Math.abs(v) < 10_000) return `${Math.round(v).toLocaleString('ko-KR')}원`;
  const m = v / 10_000;
  return `${m.toLocaleString('ko-KR', { maximumFractionDigits: m >= 100 ? 0 : 1 })}만원`;
}
const won = (v: number) => `${Math.round(v).toLocaleString('ko-KR')}원`;
const pct = (cur: number, prev: number) => (prev > 0 ? ((cur - prev) / prev) * 100 : null);
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}월 ${Number(ymd.slice(8, 10))}일`;

const INSIGHT_ICON: Record<SalesInsight['kind'], typeof Info> = {
  today: Clock,
  month: CalendarDays,
  settle: Wallet,
  weekday: CalendarDays,
  hour: Clock,
  fee: Coins,
  menu: Utensils,
  avg: Receipt,
  cancel: XCircle,
};

export function SalesBoard({ storeId }: { storeId: string }) {
  const q = useQuery(`sales-insights:${storeId}`, () => api.salesInsights(storeId), { refreshMs: 5 * 60_000 });
  const s = q.data;

  if (q.error && !s) return null;
  if (s && !s.sync.length) return <ConnectCta />;

  const lastAt = s?.sync.map((x) => x.lastAt).filter(Boolean).sort().pop() ?? null;
  const filling = s?.sync.filter((x) => !x.done && x.status === 'connected') ?? [];
  const relogin = s?.sync.filter((x) => x.status === 'needs_login' || x.status === 'error') ?? [];

  return (
    <section className="mb-6 lg:mb-8">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold tracking-tight">배달 매출</h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px] text-ink-3">
            {s?.sync.map((x) => <ChannelIcon key={x.channel} channel={x.channel} size={16} />)}
            <span>{lastAt ? `10분마다 갱신 · ${ago(lastAt)}` : '10분마다 갱신'}</span>
          </p>
        </div>
        <Link href="/settings/connections" className="shrink-0 text-[13px] font-semibold text-brand">
          연결 관리
        </Link>
      </div>

      {relogin.length > 0 && (
        <Link href="/settings/connections" className="mb-3 flex items-center gap-2 rounded-xl bg-warn-soft px-4 py-3 text-[13px] font-semibold text-warn">
          <AlertTriangle className="size-4 shrink-0" />
          {relogin.map((x) => CHANNELS[x.channel].short).join(' · ')} 로그인이 풀려 매출을 못 가져오고 있어요. 눌러서 다시 연결해 주세요
        </Link>
      )}
      {filling.length > 0 && (
        <p className="mb-3 flex items-center gap-2 rounded-xl bg-info-soft px-4 py-3 text-[13px] text-info">
          <Info className="size-4 shrink-0" />
          <span>
            지난 3년 매출을 가져오는 중이에요 ({filling.map((x) => `${CHANNELS[x.channel].short} ${md(x.backfilledTo)}부터`).join(' · ')} 들어와 있어요). 비교 숫자는 다 들어오면 정확해져요
          </span>
        </p>
      )}

      {/* 핵심 숫자 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <Tile
          label="오늘 매출"
          icon={<ShoppingBag className="size-3.5" />}
          value={s ? won(s.today.amount) : null}
          sub={s ? `${s.today.orders}건` : ''}
          delta={s ? pct(s.today.amount, s.today.lastWeek.amount) : null}
          deltaLabel="지난주 이 시간보다"
        />
        <Tile
          label={s ? `이번 달 (${Number(s.month.to.slice(8))}일까지)` : '이번 달'}
          icon={<CalendarDays className="size-3.5" />}
          value={s ? man(s.month.amount) : null}
          sub={s ? `${s.month.orders.toLocaleString('ko-KR')}건` : ''}
          delta={s ? pct(s.month.amount, s.month.prev.amount) : null}
          deltaLabel="지난달 같은 기간보다"
        />
        <Tile
          label="주문 한 건 평균"
          icon={<Receipt className="size-3.5" />}
          value={s ? (s.last30.avgOrder != null ? won(s.last30.avgOrder) : '-') : null}
          sub="최근 30일"
          delta={s && s.last30.avgOrder != null && s.last30.prevAvgOrder != null ? pct(s.last30.avgOrder, s.last30.prevAvgOrder) : null}
          deltaLabel="그 전 30일보다"
        />
        <Tile
          label="입금 예정"
          icon={<Wallet className="size-3.5" />}
          value={s ? man(s.settle.total) : null}
          sub={s?.settle.next ? `${md(s.settle.next.date)} ${man(s.settle.next.amount)}` : '정산 나온 주문 기준'}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:mt-6 lg:grid-cols-3 lg:gap-6">
        <Card className="lg:col-span-2">
          <CardHeader title="최근 30일 매출" sub={s ? `${man(s.last30.amount)} · ${s.last30.orders.toLocaleString('ko-KR')}건` : ' '} />
          <div className="px-5 pt-4 pb-5">
            {s ? (
              <>
                <BarChart
                  height={170}
                  data={s.days.map((d) => ({
                    label: String(Number(d.date.slice(8))),
                    sub: `${md(d.date)} (${DOW[new Date(`${d.date}T00:00:00Z`).getUTCDay()]}) · ${d.orders}건`,
                    value: d.amount,
                  }))}
                  format={man}
                />
                {s.channels.length > 1 && (
                  <SegmentBar
                    className="mt-4"
                    parts={s.channels.map((c) => ({ key: c.channel, label: `${c.label} ${man(c.amount)}`, value: c.amount, color: CHANNELS[c.channel].color }))}
                  />
                )}
              </>
            ) : (
              <Skeleton className="h-44" />
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="매출 인사이트" sub="숫자로 본 우리 가게" />
          <div className="flex flex-col gap-3 px-5 pt-4 pb-5">
            {!s ? (
              [0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)
            ) : s.insights.length ? (
              s.insights.map((it) => {
                const I = it.tone === 'good' ? TrendingUp : it.tone === 'bad' && (it.kind === 'month' || it.kind === 'today' || it.kind === 'avg') ? TrendingDown : INSIGHT_ICON[it.kind];
                return (
                  <div key={it.kind} className="flex gap-3">
                    <span
                      className={cn(
                        'flex size-8 shrink-0 items-center justify-center rounded-lg',
                        it.tone === 'good' ? 'bg-ok-soft text-ok' : it.tone === 'bad' ? 'bg-bad-soft text-bad' : 'bg-brand-soft text-brand',
                      )}
                    >
                      <I className="size-4" />
                    </span>
                    <p className="pt-1 text-sm leading-relaxed text-ink-2">{it.text}</p>
                  </div>
                );
              })
            ) : (
              <p className="text-sm text-ink-3">주문이 더 쌓이면 여기서 알려 드려요.</p>
            )}
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:mt-6 lg:grid-cols-3 lg:gap-6">
        <Channels s={s} />
        <Card>
          <CardHeader title="요일별 하루 평균" sub="최근 8주, 매출 있는 날만" />
          <div className="px-5 pt-4 pb-5">
            {s ? (
              <BarChart
                height={140}
                highlightLast={false}
                data={[1, 2, 3, 4, 5, 6, 0].map((d) => {
                  const w = s.weekdays[d];
                  return { label: DOW[d], sub: `${DOW[d]}요일 평균 · ${w.days}일`, value: w.avg };
                })}
                format={man}
              />
            ) : (
              <Skeleton className="h-36" />
            )}
          </div>
        </Card>
        <Hours s={s} />
      </div>

      <div className="mt-4 grid gap-4 lg:mt-6 lg:grid-cols-2 lg:gap-6">
        <Menus s={s} />
        <Mix s={s} />
      </div>
    </section>
  );
}

function Tile({ label, icon, value, sub, delta, deltaLabel }: { label: string; icon: ReactNode; value: string | null; sub?: string; delta?: number | null; deltaLabel?: string }) {
  return (
    <div className="flex flex-col rounded-2xl bg-card p-4 shadow-card">
      <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink-3">
        {icon}
        {label}
      </div>
      {value == null ? <Skeleton className="mt-2 h-7 w-24" /> : <span className="mt-1.5 text-[22px] font-bold tracking-tight text-ink tabular lg:text-2xl">{value}</span>}
      {sub && <span className="text-xs text-ink-3">{sub}</span>}
      {delta != null && Math.round(delta) !== 0 && (
        <span className={cn('mt-1 text-xs font-semibold', delta > 0 ? 'text-ok' : 'text-bad')}>
          {delta > 0 ? '▲' : '▼'} {Math.abs(Math.round(delta))}%<span className="ml-1 font-medium text-ink-3">{deltaLabel}</span>
        </span>
      )}
    </div>
  );
}

function Channels({ s }: { s?: SalesInsights }) {
  const max = Math.max(1, ...(s?.channels.map((c) => c.amount) ?? [0]));
  return (
    <Card>
      <CardHeader title="배달앱별" sub="최근 30일 · 수수료는 정산 나온 주문 기준" />
      <div className="flex flex-col gap-4 px-5 pt-4 pb-5">
        {!s ? (
          [0, 1].map((i) => <Skeleton key={i} className="h-12" />)
        ) : s.channels.length ? (
          s.channels.map((c) => (
            <div key={c.channel}>
              <div className="flex items-center gap-2">
                <ChannelIcon channel={c.channel as ChannelKey} size={22} />
                <span className="text-sm font-semibold">{c.label}</span>
                <span className="ml-auto text-sm font-bold tabular">{man(c.amount)}</span>
              </div>
              <Meter className="mt-2" value={c.amount} max={max} />
              <p className="mt-1.5 text-xs text-ink-3">
                {c.orders.toLocaleString('ko-KR')}건
                {c.feeRate != null && ` · 수수료 · 배달비 ${Math.round(c.feeRate * 100)}%`}
                {c.settle > 0 && ` · 입금 ${man(c.settle)}`}
              </p>
            </div>
          ))
        ) : (
          <p className="text-sm text-ink-3">최근 30일 주문이 없어요.</p>
        )}
      </div>
    </Card>
  );
}

function Hours({ s }: { s?: SalesInsights }) {
  // 주문이 있는 시간대만 (앞뒤 빈 시간은 자른다)
  const on = s?.hours.filter((h) => h.orders > 0) ?? [];
  const from = on.length ? on[0].hour : 10;
  const to = on.length ? on[on.length - 1].hour : 22;
  return (
    <Card>
      <CardHeader title="시간대별 주문" sub="최근 4주 (오늘 빼고)" />
      <div className="px-5 pt-4 pb-5">
        {s ? (
          <BarChart
            height={140}
            highlightLast={false}
            data={s.hours.slice(from, to + 1).map((h) => ({ label: String(h.hour), sub: `${h.hour}시 · ${man(h.amount)}`, value: h.orders }))}
            format={(v) => `${Math.round(v)}건`}
          />
        ) : (
          <Skeleton className="h-36" />
        )}
      </div>
    </Card>
  );
}

function Menus({ s }: { s?: SalesInsights }) {
  return (
    <Card>
      <CardHeader title="많이 팔린 메뉴" sub="최근 30일 배달앱 주문" />
      <ol className="flex flex-col px-5 pt-2 pb-4">
        {!s
          ? [0, 1, 2].map((i) => <Skeleton key={i} className="my-1.5 h-8" />)
          : s.menus.length
            ? s.menus.map((m, i) => (
                <li key={m.name} className="flex items-center gap-3 py-2">
                  <span className={cn('w-5 text-center text-sm font-extrabold', i === 0 ? 'text-brand' : 'text-ink-3')}>{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{m.name}</span>
                  <span className="text-[13px] text-ink-3 tabular">{m.qty.toLocaleString('ko-KR')}개</span>
                  {m.amount > 0 && <span className="w-20 text-right text-sm font-semibold tabular">{man(m.amount)}</span>}
                </li>
              ))
            : <li className="py-2 text-sm text-ink-3">메뉴 기록이 아직 없어요.</li>}
      </ol>
    </Card>
  );
}

function Mix({ s }: { s?: SalesInsights }) {
  const parts = s
    ? [
        { key: 'delivery', label: `배달 ${man(s.service.delivery)}`, value: s.service.delivery, color: 'var(--c-brand)' },
        { key: 'takeout', label: `포장 ${man(s.service.takeout)}`, value: s.service.takeout, color: 'var(--c-info)' },
        ...(s.service.eatin ? [{ key: 'eatin', label: `매장 ${man(s.service.eatin)}`, value: s.service.eatin, color: 'var(--c-warn)' }] : []),
      ]
    : [];
  return (
    <Card>
      <CardHeader title="배달 · 포장" sub="최근 30일 결제 금액" />
      <div className="flex flex-col gap-4 px-5 pt-4 pb-5">
        {s ? <SegmentBar parts={parts} height={10} /> : <Skeleton className="h-10" />}
        {s && (
          <p className="text-[13px] text-ink-3">
            취소 {s.cancel.count}건 · {man(s.cancel.amount)}
            {s.cancel.count > 0 && ` (주문의 ${Math.round(s.cancel.rate * 1000) / 10}%)`}
          </p>
        )}
      </div>
    </Card>
  );
}

function ConnectCta() {
  return (
    <Card className="mb-6 flex items-center gap-4 p-5 lg:mb-8">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
        <ShoppingBag className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-bold">배달앱을 연결하면 매출을 여기서 봐요</p>
        <p className="mt-0.5 text-[13px] text-ink-3">배민 · 쿠팡이츠 · 요기요 · 배달특급 주문과 정산을 10분마다 가져와요</p>
      </div>
      <Link href="/settings/connections" className="shrink-0 text-sm font-semibold text-brand">
        연결하기
      </Link>
    </Card>
  );
}
