'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ImageIcon, RotateCcw } from 'lucide-react';
import { ago, type JobRow, type JobState } from '@lite/shared';
import { Badge, Button, Chip, Sheet, Skeleton, useToast } from '@lite/ui';
import { DataTable, PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { JOB_KIND, JOB_STATE } from '@/lib/fmt';
import { invalidate, useQuery } from '@/lib/query';

const STATES: (JobState | 'all')[] = ['all', 'failed', 'challenge', 'queued', 'leased', 'done'];
const KINDS = [
  { value: '', label: '모든 작업' },
  { value: 'naver.', label: '네이버' },
  { value: 'ai.', label: 'AI' },
];

export default function JobsPage() {
  return (
    <Suspense>
      <Jobs />
    </Suspense>
  );
}

function Jobs() {
  const sp = useSearchParams();
  const toast = useToast();
  const [state, setState] = useState<JobState | 'all'>((sp.get('state') as JobState) ?? 'all');
  const [kind, setKind] = useState('');
  const [shot, setShot] = useState<JobRow | null>(null);
  const { data } = useQuery(`jobs:${state}:${kind}`, () => api.jobs({ state, kind }), { refreshMs: 10_000 });

  const retry = async (j: JobRow) => {
    await api.retryJob(j.id);
    toast('다시 대기열에 넣었어요');
    invalidate('jobs:');
  };

  return (
    <>
      <PageTitle title="작업" desc="10초마다 새로 읽어요 · 실패는 3번 시도한 뒤" />
      <div className="scrollbar-none -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        {STATES.map((s) => (
          <Chip key={s} active={state === s} onClick={() => setState(s)}>
            {s === 'all' ? '전체' : JOB_STATE[s].label}
          </Chip>
        ))}
        <span className="mx-1 w-px shrink-0 bg-line" />
        {KINDS.map((k) => (
          <Chip key={k.value} active={kind === k.value} onClick={() => setKind(k.value)}>
            {k.label}
          </Chip>
        ))}
      </div>

      {!data ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <DataTable
          rows={data}
          rowKey={(j) => j.id}
          empty="작업이 없어요"
          cols={[
            { label: '시간', cell: (j) => <span className="whitespace-nowrap text-ink-3">{ago(j.createdAt)}</span> },
            {
              label: '작업',
              cell: (j) => (
                <span>
                  <span className="block font-medium">{JOB_KIND[j.kind] ?? j.kind}</span>
                  <span className="block font-mono text-[11px] text-ink-3">{j.id}</span>
                </span>
              ),
            },
            { label: '매장', cell: (j) => j.storeName ?? '-' },
            { label: '맥미니', cell: (j) => <span className="text-ink-2">{j.workerName ?? '-'}</span> },
            { label: '상태', cell: (j) => <Badge tone={JOB_STATE[j.state].tone}>{JOB_STATE[j.state].label}</Badge> },
            {
              label: '메모',
              cell: (j) =>
                j.error ? (
                  <span className="line-clamp-2 max-w-72 text-xs text-bad">{j.error}</span>
                ) : (
                  <span className="text-xs text-ink-3">{j.note}</span>
                ),
            },
            { label: '', align: 'right', cell: (j) => <Actions j={j} onShot={setShot} onRetry={retry} /> },
          ]}
          mobile={(j) => (
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{JOB_KIND[j.kind] ?? j.kind}</span>
                <Badge tone={JOB_STATE[j.state].tone}>{JOB_STATE[j.state].label}</Badge>
              </div>
              <div className="mt-0.5 text-xs text-ink-3">
                {j.storeName ?? '-'} · {j.workerName ?? '대기'} · {ago(j.createdAt)}
              </div>
              {j.error ? (
                <div className="mt-1.5 text-xs text-bad">{j.error}</div>
              ) : (
                j.note && <div className="mt-1.5 text-xs text-ink-3">{j.note}</div>
              )}
              {j.state === 'failed' && (
                <div className="mt-2 flex gap-1">
                  <Actions j={j} onShot={setShot} onRetry={retry} />
                </div>
              )}
            </div>
          )}
        />
      )}

      <Sheet open={!!shot} onClose={() => setShot(null)} title="실패 때 화면" size="lg">
        {shot?.screenshot && (
          <div className="flex flex-col gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shot.screenshot} alt="" className="w-full rounded-xl border border-line" />
            <p className="text-sm text-bad">{shot.error}</p>
          </div>
        )}
      </Sheet>
    </>
  );
}

function Actions({ j, onShot, onRetry }: { j: JobRow; onShot: (j: JobRow) => void; onRetry: (j: JobRow) => void }) {
  if (j.state !== 'failed') return null;
  return (
    <span className="inline-flex gap-1">
      {j.screenshot && (
        <Button size="sm" variant="ghost" onClick={() => onShot(j)}>
          <ImageIcon className="size-3.5" /> 화면
        </Button>
      )}
      <Button size="sm" variant="secondary" onClick={() => onRetry(j)}>
        <RotateCcw className="size-3.5" /> 다시
      </Button>
    </span>
  );
}
