'use client';

import Link from 'next/link';
import { AlertTriangle, ArrowRight, Bot, Globe, Server } from 'lucide-react';
import { Badge, BarChart, Card, CardHeader, LineChart, Skeleton, StatTile } from '@lite/ui';
import { ago } from '@lite/shared';
import { PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { day, left, wonShort } from '@/lib/fmt';
import { useQuery } from '@/lib/query';

export default function Dashboard() {
  const { data: s } = useQuery('summary', () => api.summary(), { refreshMs: 30_000 });
  const { data: workers } = useQuery('workers', () => api.workers(), { refreshMs: 30_000 });
  const { data: failed } = useQuery('jobs:failed', () => api.jobs({ state: 'failed' }), { refreshMs: 30_000 });

  if (!s) return <Loading />;
  const prevMrr = s.mrrTrend[0]?.mrr ?? s.mrr;
  const signups7 = s.signups.slice(-7).reduce((a, b) => a + b.count, 0);
  const signupsPrev7 = s.signups.slice(0, 7).reduce((a, b) => a + b.count, 0);
  const offline = workers?.filter((w) => !w.online) ?? [];
  const limited = workers?.filter((w) => w.subscription?.limitedUntil) ?? [];

  return (
    <>
      <PageTitle title="대시보드" desc="30초마다 새로 읽어요" />

      {/* 손 볼 일 */}
      {(offline.length > 0 || limited.length > 0 || s.queue.oldestMin >= 10 || (failed?.length ?? 0) > 0) && (
        <div className="mb-5 flex flex-col gap-2">
          {offline.map((w) => (
            <Alert key={w.id} href="/workers" icon={<Server className="size-4" />} text={`${w.name} 꺼짐 · 마지막 ${w.lastSeenAt ? ago(w.lastSeenAt) : '없음'}`} />
          ))}
          {limited.map((w) => (
            <Alert key={w.id} href="/ai" icon={<Bot className="size-4" />} text={`${w.subscription!.label} 사용 한도 · ${left(w.subscription!.limitedUntil!)} 뒤 풀림`} tone="warn" />
          ))}
          {s.queue.oldestMin >= 10 && <Alert href="/jobs" icon={<AlertTriangle className="size-4" />} text={`가장 오래 기다린 작업 ${s.queue.oldestMin}분`} tone="warn" />}
          {!!failed?.length && <Alert href="/jobs?state=failed" icon={<AlertTriangle className="size-4" />} text={`실패한 작업 ${failed.length}건`} />}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="월 반복 매출" value={wonShort(s.mrr)} unit="원" delta={prevMrr > 0 ? ((s.mrr - prevMrr) / prevMrr) * 100 : null} deltaLabel="% · 30일 전보다" trend={s.mrrTrend.map((d) => d.mrr)} />
        <StatTile label="결제 중" value={s.paying.toLocaleString('ko-KR')} unit="명" />
        <StatTile label="체험 중" value={s.trialing.toLocaleString('ko-KR')} unit="명" />
        <StatTile label="30일 해지율" value={s.churn30d.toFixed(1)} unit="%" goodWhenUp={false} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <Card className="p-5 lg:col-span-3">
          <CardHeader className="p-0!" title="월 반복 매출" sub="최근 30일" />
          <LineChart className="mt-4" height={200} data={s.mrrTrend.map((d) => ({ label: day(d.date), value: d.mrr }))} format={(v) => `${wonShort(v)}원`} />
        </Card>
        <Card className="p-5 lg:col-span-2">
          <CardHeader className="p-0!" title="가입" sub={`최근 7일 ${signups7}명 · 그 전 7일 ${signupsPrev7}명`} />
          <BarChart className="mt-4" height={200} data={s.signups.map((d) => ({ label: day(d.date), value: d.count }))} format={(v) => `${v}명`} />
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <CardHeader className="p-0!" title="오늘 한 일" />
          <dl className="mt-3 grid grid-cols-2 gap-y-3 sm:grid-cols-3">
            <Num label="가져온 리뷰 · 댓글" v={s.today.collected} />
            <Num label="올린 답글" v={s.today.replied} />
            <Num label="올린 게시글" v={s.today.posted} />
            <Num label="AI 작업" v={s.today.aiJobs} />
            <Num label="실패한 작업" v={s.today.failedJobs} bad />
          </dl>
        </Card>
        <Card className="p-5">
          <CardHeader className="p-0!" title="대기열" action={<Link href="/jobs" className="text-sm text-brand">작업 보기</Link>} />
          <dl className="mt-3 grid grid-cols-3 gap-y-3">
            <Num label="브라우저 (맥미니)" v={s.queue.browser} />
            <Num label="AI (구독)" v={s.queue.ai} />
            <Num label="가장 오래 기다림" v={s.queue.oldestMin} unit="분" bad={s.queue.oldestMin >= 10} />
          </dl>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {workers?.map((w) => (
              <Badge key={w.id} tone={!w.online ? 'bad' : w.subscription?.limitedUntil ? 'warn' : 'ok'} dot>
                {w.name} {w.online ? `${w.running}/${w.concurrency}` : '꺼짐'}
              </Badge>
            ))}
          </div>
        </Card>
      </div>

      <div className="mt-4 flex items-center gap-2 text-xs text-ink-3">
        <Globe className="size-3.5" /> 사장님 {s.owners.toLocaleString('ko-KR')}명 · 매장 {s.stores.toLocaleString('ko-KR')}곳
      </div>
    </>
  );
}

function Num({ label, v, unit, bad }: { label: string; v: number; unit?: string; bad?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className={`mt-0.5 text-xl font-bold tabular ${bad && v > 0 ? 'text-bad' : ''}`}>
        {v.toLocaleString('ko-KR')}
        {unit && <span className="ml-0.5 text-sm font-medium text-ink-3">{unit}</span>}
      </dd>
    </div>
  );
}

function Alert({ href, icon, text, tone = 'bad' }: { href: string; icon: React.ReactNode; text: string; tone?: 'bad' | 'warn' }) {
  return (
    <Link href={href} className={`flex items-center gap-2.5 rounded-xl px-4 py-3 text-sm font-medium ${tone === 'bad' ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn'}`}>
      {icon}
      <span className="flex-1">{text}</span>
      <ArrowRight className="size-4" />
    </Link>
  );
}

function Loading() {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className="h-28 rounded-2xl" />
      ))}
      <Skeleton className="col-span-2 h-72 rounded-2xl lg:col-span-4" />
    </div>
  );
}
