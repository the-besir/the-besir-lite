'use client';

import { useMemo, useState } from 'react';
import { Badge, BarChart, Card, CardHeader, Segmented, Skeleton, StatTile } from '@lite/ui';
import { DataTable, PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { day, JOB_KIND, left } from '@/lib/fmt';
import { useQuery } from '@/lib/query';

const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));

export default function AiUsagePage() {
  const [days, setDays] = useState<'7' | '30'>('7');
  const { data } = useQuery(`ai:${days}`, () => api.aiUsage(Number(days)));
  const { data: workers } = useQuery('workers', () => api.workers(), { refreshMs: 30_000 });
  const ai = workers?.filter((w) => w.kind === 'ai') ?? [];

  const { perDay, perKind, total } = useMemo(() => {
    const rows = data ?? [];
    const dayMap = new Map<string, number>();
    const kindMap = new Map<string, { kind: string; jobs: number; inputTokens: number; outputTokens: number; sec: number }>();
    for (const r of rows) {
      const d = r.date.slice(0, 10);
      dayMap.set(d, (dayMap.get(d) ?? 0) + r.jobs);
      const k = kindMap.get(r.kind) ?? { kind: r.kind, jobs: 0, inputTokens: 0, outputTokens: 0, sec: 0 };
      k.jobs += r.jobs;
      k.inputTokens += r.inputTokens;
      k.outputTokens += r.outputTokens;
      k.sec += r.avgSec * r.jobs;
      kindMap.set(r.kind, k);
    }
    const perKind = [...kindMap.values()].sort((a, b) => b.jobs - a.jobs);
    return {
      perDay: [...dayMap.entries()].map(([d, v]) => ({ label: day(d), value: v })),
      perKind,
      total: perKind.reduce((s, k) => ({ jobs: s.jobs + k.jobs, tokens: s.tokens + k.inputTokens + k.outputTokens, sec: s.sec + k.sec }), { jobs: 0, tokens: 0, sec: 0 }),
    };
  }, [data]);

  return (
    <>
      <PageTitle
        title="AI 사용량"
        desc="맥미니 구독 Claude 로 돌린 작업 (종량 API 아님)"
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
            <StatTile label="토큰 (입력+출력)" value={tok(total.tokens)} />
            <StatTile label="평균 걸린 시간" value={total.jobs ? Math.round(total.sec / total.jobs) : 0} unit="초" goodWhenUp={false} className="col-span-2 lg:col-span-1" />
          </div>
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
              { label: '평균', cell: (k) => `${Math.round(k.sec / (k.jobs || 1))}초`, align: 'right' },
            ]}
            mobile={(k) => (
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">{JOB_KIND[k.kind] ?? k.kind}</div>
                  <div className="text-xs text-ink-3">
                    토큰 {tok(k.inputTokens)} / {tok(k.outputTokens)} · 평균 {Math.round(k.sec / (k.jobs || 1))}초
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
