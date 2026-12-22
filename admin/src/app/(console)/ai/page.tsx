'use client';

import { useMemo, useState } from 'react';
import { Badge, BarChart, Card, CardHeader, Segmented, Skeleton, StatTile } from '@lite/ui';
import { DataTable, PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { day, JOB_KIND, left } from '@/lib/fmt';
import { useQuery } from '@/lib/query';

/** 원 환산 (대략). 정확한 값이 아니라 감을 잡으려고 */
const KRW_PER_USD = 1450;
const usd = (v: number) => (v >= 100 ? `$${Math.round(v).toLocaleString('en-US')}` : `$${v.toFixed(v >= 1 ? 2 : 3)}`);
const krw = (v: number) => {
  const w = v * KRW_PER_USD;
  return w >= 10_000 ? `약 ${Math.round(w / 10_000).toLocaleString('ko-KR')}만원` : `약 ${Math.round(w).toLocaleString('ko-KR')}원`;
};

const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));

export default function AiUsagePage() {
  const [days, setDays] = useState<'7' | '30'>('7');
  const { data } = useQuery(`ai:${days}`, () => api.aiUsage(Number(days)));
  const { data: workers } = useQuery('workers', () => api.workers(), { refreshMs: 30_000 });
  const ai = workers?.filter((w) => w.kind === 'ai') ?? [];

  const { perDay, perKind, total } = useMemo(() => {
    const rows = data ?? [];
    const dayMap = new Map<string, number>();
    const kindMap = new Map<string, { kind: string; jobs: number; inputTokens: number; outputTokens: number; cacheTokens: number; apiUsd: number; sec: number }>();
    for (const r of rows) {
      const d = r.date.slice(0, 10);
      dayMap.set(d, (dayMap.get(d) ?? 0) + r.jobs);
      const k = kindMap.get(r.kind) ?? { kind: r.kind, jobs: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0, apiUsd: 0, sec: 0 };
      k.jobs += r.jobs;
      k.inputTokens += r.inputTokens;
      k.outputTokens += r.outputTokens;
      k.cacheTokens += r.cacheReadTokens + r.cacheWriteTokens;
      k.apiUsd += r.apiUsd;
      k.sec += r.avgSec * r.jobs;
      kindMap.set(r.kind, k);
    }
    const perKind = [...kindMap.values()].sort((a, b) => b.jobs - a.jobs);
    return {
      perDay: [...dayMap.entries()].map(([d, v]) => ({ label: day(d), value: v })),
      perKind,
      total: perKind.reduce(
        (s, k) => ({ jobs: s.jobs + k.jobs, tokens: s.tokens + k.inputTokens + k.outputTokens + k.cacheTokens, apiUsd: s.apiUsd + k.apiUsd, sec: s.sec + k.sec }),
        { jobs: 0, tokens: 0, apiUsd: 0, sec: 0 },
      ),
    };
  }, [data]);

  return (
    <>
      <PageTitle
        title="AI 사용량"
        desc="구독 Claude 로 돌린 작업 (종량 API 아님) · API 로 바꾸면 얼마인지 함께"
        right={
          <Segmented
            size="sm"
            value={days}
            onChange={setDays}
            options={[
              { value: '7', label: '7일' },
              { value: '30', label: '30일' },
            ]}
          />
        }
      />

      {ai.length > 0 && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          {ai.map((w) => (
            <Card key={w.id} className="flex items-center justify-between gap-3 p-4">
              <div>
                <div className="font-semibold">{w.subscription?.label ?? w.name}</div>
                <div className="text-xs text-ink-3">
                  {w.name} · 오늘 {w.subscription?.jobs24h.toLocaleString('ko-KR') ?? 0}건
                </div>
              </div>
              <Badge tone={!w.online ? 'bad' : w.subscription?.limitedUntil ? 'warn' : 'ok'} dot>
                {!w.online ? '꺼짐' : w.subscription?.limitedUntil ? `한도 · ${left(w.subscription.limitedUntil)} 뒤` : '정상'}
              </Badge>
            </Card>
          ))}
        </div>
      )}

      {!data ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <StatTile label="작업" value={total.jobs.toLocaleString('ko-KR')} unit="건" />
            <StatTile label="토큰 (입력+출력+캐시)" value={tok(total.tokens)} />
            <StatTile label="평균 걸린 시간" value={total.jobs ? Math.round(total.sec / total.jobs) : 0} unit="초" goodWhenUp={false} className="col-span-2 lg:col-span-1" />
          </div>
          <Card className="mt-3 p-5">
            <CardHeader
              className="p-0!"
              title="API 로 바꾸면 예상 비용"
              sub={`지금은 구독이라 따로 나가는 돈은 없어요. 같은 작업을 종량 API 로 했다면 낼 돈이에요 (1달러 ${KRW_PER_USD.toLocaleString('ko-KR')}원으로 환산)`}
            />
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <div className="text-xs text-ink-3">최근 {days}일</div>
                <div className="mt-1 text-2xl font-bold tabular">{usd(total.apiUsd)}</div>
                <div className="text-xs text-ink-3">{krw(total.apiUsd)}</div>
              </div>
              <div>
                <div className="text-xs text-ink-3">한 달(30일)로 치면</div>
                <div className="mt-1 text-2xl font-bold tabular">{usd((total.apiUsd / Number(days)) * 30)}</div>
                <div className="text-xs text-ink-3">{krw((total.apiUsd / Number(days)) * 30)}</div>
              </div>
              <div>
                <div className="text-xs text-ink-3">작업 1건당</div>
                <div className="mt-1 text-2xl font-bold tabular">{usd(total.jobs ? total.apiUsd / total.jobs : 0)}</div>
                <div className="text-xs text-ink-3">{krw(total.jobs ? total.apiUsd / total.jobs : 0)}</div>
              </div>
            </div>
            <p className="mt-3 text-xs text-ink-3">
              Claude Code 가 작업마다 계산한 API 값(캐시 포함)을 더했어요. 12월 22일 이전 작업은 캐시 토큰이 기록되지 않아 실제보다 적게 나와요.
            </p>
          </Card>
          <Card className="mt-4 p-5">
            <CardHeader className="p-0!" title="하루 작업 수" />
            <BarChart className="mt-4" height={180} data={perDay} format={(v) => `${v.toLocaleString('ko-KR')}건`} />
          </Card>
          <h2 className="mt-6 mb-3 text-lg font-bold">작업 종류별</h2>
          <DataTable
            rows={perKind}
            rowKey={(k) => k.kind}
            cols={[
              { label: '종류', cell: (k) => <span className="font-medium">{JOB_KIND[k.kind] ?? k.kind}</span> },
              { label: '작업', cell: (k) => k.jobs.toLocaleString('ko-KR'), align: 'right' },
              { label: '입력 토큰', cell: (k) => tok(k.inputTokens), align: 'right' },
              { label: '출력 토큰', cell: (k) => tok(k.outputTokens), align: 'right' },
              { label: '캐시 토큰', cell: (k) => tok(k.cacheTokens), align: 'right' },
              { label: 'API 환산', cell: (k) => <span className="font-medium">{usd(k.apiUsd)}</span>, align: 'right' },
              { label: '평균', cell: (k) => `${Math.round(k.sec / (k.jobs || 1))}초`, align: 'right' },
            ]}
            mobile={(k) => (
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">{JOB_KIND[k.kind] ?? k.kind}</div>
                  <div className="text-xs text-ink-3">
                    토큰 {tok(k.inputTokens)} / {tok(k.outputTokens)} · API {usd(k.apiUsd)} · 평균 {Math.round(k.sec / (k.jobs || 1))}초
                  </div>
                </div>
                <div className="font-semibold tabular">{k.jobs.toLocaleString('ko-KR')}건</div>
              </div>
            )}
          />
        </>
      )}
    </>
  );
}
