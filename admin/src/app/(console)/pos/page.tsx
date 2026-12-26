'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Check, Hammer, RotateCcw } from 'lucide-react';
import { ago, type AdminPosVendor, type PosVendorStatus } from '@lite/shared';
import { Badge, Button, Card, Chip, Empty, Skeleton, useToast } from '@lite/ui';
import { PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { CONN_STATUS, JOB_STATE, dateTime } from '@/lib/fmt';
import { invalidate, useQuery } from '@/lib/query';

const STATUS: Record<PosVendorStatus, { label: string; tone: 'ok' | 'bad' | 'neutral' | 'warn' | 'info' | 'brand' }> = {
  requested: { label: '신청됨', tone: 'neutral' },
  building: { label: '자동 개발 중', tone: 'info' },
  ready: { label: '연동됨', tone: 'ok' },
  failed: { label: '자동 개발 실패', tone: 'bad' },
};

const FILTERS = ['todo', 'all', 'ready'] as const;

/**
 * POS 신청: 사장님이 처음 보는 POS 사이트를 넣으면 여기에 생긴다.
 * 맥미니 builder 가 그 사이트에 맞는 연동 코드를 만들어 수집기 레포에 올리고 수집기를 다시 띄우면 '연동됨'으로 바뀌고,
 * 기다리던 매장은 자동으로 로그인 → 매출 수집을 시작한다
 */
export default function PosVendorsPage() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('todo');
  const { data } = useQuery('pos-vendors', () => api.posVendors(), { refreshMs: 20_000 });
  const rows = data?.filter((v) => (filter === 'all' ? true : filter === 'ready' ? v.status === 'ready' : v.status !== 'ready'));
  const todo = data?.filter((v) => v.status !== 'ready').length ?? 0;

  return (
    <>
      <PageTitle title="POS 신청" desc="처음 보는 POS 는 맥미니가 연동 코드를 자동으로 만들어 올리고, 끝나면 기다리던 매장이 바로 연결돼요" />
      <div className="mb-4 flex gap-1.5">
        {FILTERS.map((f) => (
          <Chip key={f} active={filter === f} onClick={() => setFilter(f)}>
            {f === 'todo' ? '처리 중' : f === 'all' ? '전체' : '연동됨'}
            {f === 'todo' && todo > 0 && <span className="ml-1 text-bad tabular">{todo}</span>}
          </Chip>
        ))}
      </div>
      {!rows ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : !rows.length ? (
        <Empty icon={<Hammer className="size-6" />} title={filter === 'todo' ? '처리할 POS 신청이 없어요' : 'POS 가 없어요'} />
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((v) => (
            <VendorCard key={v.key} v={v} />
          ))}
        </div>
      )}
    </>
  );
}

function VendorCard({ v }: { v: AdminPosVendor }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (what: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(what);
    try {
      await fn();
      invalidate('pos-vendors');
      toast(done, { tone: 'ok' });
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };
  const st = STATUS[v.status];
  const running = v.job && (v.job.state === 'queued' || v.job.state === 'leased');

  return (
    <Card className="p-4 lg:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[17px] font-bold">{v.name}</span>
            <Badge tone={st.tone} dot>
              {st.label}
            </Badge>
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-ink-2">{v.key}</code>
          </div>
          <p className="mt-1 break-all text-[13px] text-ink-3">
            {v.loginUrl ? (
              <a href={v.loginUrl} target="_blank" rel="noreferrer" className="hover:underline">
                {v.loginUrl}
              </a>
            ) : (
              v.hosts.join(', ')
            )}
            {' · '}신청 {ago(v.createdAt)}
            {v.builtAt && ` · 연동 ${dateTime(v.builtAt)}`}
            {v.commit && ` · 커밋 ${v.commit.slice(0, 8)}`}
          </p>
        </div>
        <div className="flex gap-2">
          {v.status !== 'ready' && (
            <Button size="sm" variant={v.status === 'failed' ? 'primary' : 'secondary'} disabled={!!running || !v.requests.length} loading={busy === 'build'} onClick={() => run('build', () => api.buildPosVendor(v.key), '맥미니에 자동 개발을 맡겼어요')}>
              <RotateCcw className="size-3.5" /> {v.status === 'failed' ? '다시 자동 개발' : '자동 개발'}
            </Button>
          )}
          {v.status !== 'ready' && (
            <Button size="sm" variant="ghost" loading={busy === 'ready'} onClick={() => run('ready', () => api.updatePosVendor(v.key, { status: 'ready' }), '연동됨으로 바꾸고 기다리던 매장을 로그인시켜요')}>
              <Check className="size-3.5" /> 손으로 올림 · 연동됨
            </Button>
          )}
        </div>
      </div>

      {v.job && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
          <Badge tone={JOB_STATE[v.job.state as keyof typeof JOB_STATE]?.tone ?? 'neutral'}>{JOB_STATE[v.job.state as keyof typeof JOB_STATE]?.label ?? v.job.state}</Badge>
          <span>
            자동 개발 작업 {v.job.startedAt ? `${ago(v.job.startedAt)} 시작` : '대기 중'}
            {v.job.finishedAt && ` · ${ago(v.job.finishedAt)} 끝남`}
          </span>
          <Link href="/jobs" className="text-brand hover:underline">
            작업 보기
          </Link>
        </div>
      )}
      {v.note && <pre className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap rounded-xl bg-muted p-3 text-xs leading-relaxed text-ink-2">{v.note}</pre>}

      <div className="mt-4">
        <p className="mb-1.5 text-xs font-semibold text-ink-3">이 POS 로 연결한 매장 {v.requests.length}</p>
        {!v.requests.length ? (
          <p className="text-[13px] text-ink-3">아직 없어요 (자동 개발에는 시험할 사장님 계정이 하나 필요해요)</p>
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {v.requests.map((r) => (
              <li key={r.connectionId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[13px]">
                <Link href={`/owners/${r.ownerId}`} className="min-w-0 hover:underline">
                  <span className="font-medium">{r.storeName}</span>
                  <span className="ml-1.5 text-ink-3">
                    {r.ownerName} · {r.account ?? '-'}
                  </span>
                </Link>
                <span className="flex items-center gap-2">
                  {r.siteUrl && <span className="hidden max-w-[260px] truncate text-ink-3 md:inline">{r.siteUrl}</span>}
                  <Badge tone={CONN_STATUS[r.status].tone} dot>
                    {CONN_STATUS[r.status].label}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
