'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { ago, CHANNELS, type AdminConnection, type ChannelKey } from '@lite/shared';
import { Badge, Button, ChannelIcon, Chip, Sheet, Skeleton, useToast, cn } from '@lite/ui';
import { DataTable, PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { CONN_STATUS } from '@/lib/fmt';
import { invalidate, useQuery } from '@/lib/query';

const STATUSES = ['all', 'needs_login', 'challenge', 'error', 'connected'] as const;

export default function ConnectionsPage() {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('all');
  const [channel, setChannel] = useState<ChannelKey | 'all'>('all');
  const { data } = useQuery(`conns:${status}:${channel}`, () => api.connections({ status, channel }), { refreshMs: 30_000 });
  const { data: all } = useQuery('conns:all:all', () => api.connections({}));
  const [moving, setMoving] = useState<AdminConnection | null>(null);
  const count = (s: string) => all?.filter((c) => c.status === s).length ?? 0;

  return (
    <>
      <PageTitle title="연결 상태" desc="다시 로그인이 필요한 계정은 사장님 앱에 알림이 가요" />
      <div className="scrollbar-none -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        {STATUSES.map((s) => (
          <Chip key={s} active={status === s} onClick={() => setStatus(s)}>
            {s === 'all' ? '전체' : CONN_STATUS[s].label}
            {s !== 'all' && s !== 'connected' && count(s) > 0 && <span className="ml-1 text-bad tabular">{count(s)}</span>}
          </Chip>
        ))}
        <span className="mx-1 w-px shrink-0 bg-line" />
        {(['all', 'naver', 'ig', 'th', 'pos'] as const).map((c) => (
          <Chip key={c} active={channel === c} onClick={() => setChannel(c)}>
            {c === 'all' ? '모든 채널' : CHANNELS[c].short}
          </Chip>
        ))}
      </div>

      {!data ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <DataTable
          rows={data}
          rowKey={(c) => c.id}
          empty="해당하는 연결이 없어요"
          cols={[
            {
              label: '채널',
              cell: (c) => (
                <span className="flex items-center gap-2">
                  <ChannelIcon channel={c.channel} size={24} /> {CHANNELS[c.channel].short}
                </span>
              ),
            },
            {
              label: '매장 · 사장님',
              cell: (c) => (
                <Link href={`/owners/${c.ownerId}`} className="hover:underline">
                  <span className="block font-medium">{c.storeName}</span>
                  <span className="block text-xs text-ink-3">{c.ownerName}</span>
                </Link>
              ),
            },
            { label: '계정', cell: (c) => <span className="text-ink-2">{c.account ?? '-'}</span> },
            { label: '상태', cell: (c) => <Status c={c} /> },
            { label: '맥미니', cell: (c) => <span className="text-ink-2">{c.workerName ?? 'API'}</span> },
            { label: '마지막 동기화', cell: (c) => <span className="text-ink-3">{c.lastSyncAt ? ago(c.lastSyncAt) : '-'}</span> },
            {
              label: '',
              align: 'right',
              cell: (c) =>
                CHANNELS[c.channel].via === 'mac' && (
                  <Button size="sm" variant="ghost" onClick={() => setMoving(c)}>
                    <ArrowRightLeft className="size-3.5" /> 맥 옮기기
                  </Button>
                ),
            },
          ]}
          mobile={(c) => (
            <div className="flex items-start gap-3">
              <ChannelIcon channel={c.channel} size={32} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold">{c.storeName}</span>
                  <Status c={c} />
                </div>
                <div className="mt-0.5 text-xs text-ink-3">
                  {c.ownerName} · {c.account ?? '-'} · {c.workerName ?? 'API'} · {c.lastSyncAt ? ago(c.lastSyncAt) : '-'}
                </div>
                {CHANNELS[c.channel].via === 'mac' && (
                  <button className="mt-2 flex items-center gap-1 text-xs font-medium text-brand" onClick={() => setMoving(c)}>
                    <ArrowRightLeft className="size-3" /> 맥 옮기기
                  </button>
                )}
              </div>
            </div>
          )}
        />
      )}
      <MoveSheet c={moving} onClose={() => setMoving(null)} />
    </>
  );
}

function Status({ c }: { c: AdminConnection }) {
  return (
    <span className="flex flex-col items-start gap-0.5">
      <Badge tone={CONN_STATUS[c.status].tone} dot>
        {CONN_STATUS[c.status].label}
      </Badge>
      {c.error && <span className="hidden text-xs text-ink-3 md:block">{c.error}</span>}
    </span>
  );
}

function MoveSheet({ c, onClose }: { c: AdminConnection | null; onClose: () => void }) {
  const toast = useToast();
  const { data: workers } = useQuery('workers', () => api.workers());
  const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = workers?.filter((w) => w.kind === 'browser') ?? [];

  return (
    <Sheet
      open={!!c}
      onClose={onClose}
      title="다른 맥미니로 옮기기"
      size="sm"
      footer={
        <Button
          block
          loading={busy}
          disabled={!to || to === c?.workerId}
          onClick={async () => {
            if (!c || !to) return;
            setBusy(true);
            try {
              await api.moveConnection(c.id, to);
              toast('옮겼어요. 새 맥에서 다시 로그인해요');
              invalidate('conns:');
              onClose();
            } finally {
              setBusy(false);
            }
          }}
        >
          옮기기
        </Button>
      }
    >
      {c && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-2">
            {c.storeName} · {CHANNELS[c.channel].short} ({c.account}). 세션은 맥마다 따로라 옮기면 새 맥에서 한 번 다시 로그인해요. 추가 인증이 나오면 사장님 앱으로 물어봐요.
          </p>
          <div className="flex flex-col gap-2">
            {list.map((w) => (
              <button
                key={w.id}
                disabled={!w.online}
                onClick={() => setTo(w.id)}
                className={cn(
                  'flex items-center justify-between rounded-xl border px-4 py-3 text-left text-sm transition disabled:opacity-40',
                  to === w.id ? 'border-brand bg-brand-soft' : 'border-line hover:bg-hover',
                )}
              >
                <span>
                  <span className="font-medium">{w.name}</span>
                  {w.id === c.workerId && <span className="ml-1.5 text-xs text-ink-3">지금</span>}
                </span>
                <span className="text-xs text-ink-3 tabular">{w.online ? `계정 ${w.accounts} · ${w.running}/${w.concurrency}` : '꺼짐'}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}
