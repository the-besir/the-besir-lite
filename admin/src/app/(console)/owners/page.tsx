'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Search } from 'lucide-react';
import { ago, PLANS, type PlanKey, type SubscriptionStatus } from '@lite/shared';
import { Avatar, Badge, Chip, Input, Skeleton } from '@lite/ui';
import { ConnDots } from '@/components/conn-dots';
import { DataTable, PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { SUB_STATUS, won } from '@/lib/fmt';
import { useQuery } from '@/lib/query';

export default function OwnersPage() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [plan, setPlan] = useState<PlanKey | 'all'>('all');
  const [status, setStatus] = useState<SubscriptionStatus | 'all'>('all');
  const { data } = useQuery(`owners:${q}:${plan}:${status}`, () => api.owners({ q, plan, status }));

  return (
    <>
      <PageTitle title="사장님 · 매장" desc={data ? `${data.length}명` : undefined} />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative lg:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름 · 이메일 · 전화" className="pl-9" />
        </div>
        <div className="scrollbar-none -mx-4 flex gap-1.5 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          {(['all', 'free', 'basic', 'pro', 'plus'] as const).map((p) => (
            <Chip key={p} active={plan === p} onClick={() => setPlan(p)}>
              {p === 'all' ? '모든 요금제' : PLANS[p].name}
            </Chip>
          ))}
          <span className="mx-1 w-px shrink-0 bg-line" />
          {(['all', 'trialing', 'active', 'past_due', 'canceled'] as const).map((s) => (
            <Chip key={s} active={status === s} onClick={() => setStatus(s)}>
              {s === 'all' ? '모든 상태' : SUB_STATUS[s].label}
            </Chip>
          ))}
        </div>
      </div>

      {!data ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <DataTable
          rows={data}
          rowKey={(o) => o.id}
          onRow={(o) => router.push(`/owners/${o.id}`)}
          empty="조건에 맞는 사장님이 없어요"
          cols={[
            {
              label: '사장님',
              cell: (o) => (
                <span className="flex items-center gap-3">
                  <Avatar name={o.name} size={32} />
                  <span>
                    <span className="block font-semibold">{o.name}</span>
                    <span className="block text-xs text-ink-3">{o.email}</span>
                  </span>
                </span>
              ),
            },
            { label: '요금제', cell: (o) => <span className="font-medium">{PLANS[o.plan].name}</span> },
            { label: '상태', cell: (o) => <Badge tone={SUB_STATUS[o.status].tone}>{SUB_STATUS[o.status].label}</Badge> },
            { label: '매장', cell: (o) => `${o.stores}곳`, align: 'right' },
            { label: '연결', cell: (o) => <ConnDots c={o.connections} /> },
            { label: '월 결제', cell: (o) => (o.mrr ? won(o.mrr) : '-'), align: 'right' },
            { label: '마지막 사용', cell: (o) => <span className="text-ink-3">{o.lastActiveAt ? ago(o.lastActiveAt) : '-'}</span> },
            { label: '가입', cell: (o) => <span className="text-ink-3">{ago(o.createdAt)}</span> },
          ]}
          mobile={(o) => (
            <div className="flex items-center gap-3">
              <Avatar name={o.name} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold">{o.name}</span>
                  <Badge tone={SUB_STATUS[o.status].tone}>{SUB_STATUS[o.status].label}</Badge>
                </div>
                <div className="mt-0.5 text-xs text-ink-3">
                  {PLANS[o.plan].name} · 매장 {o.stores}곳 · {o.lastActiveAt ? ago(o.lastActiveAt) : '-'}
                </div>
              </div>
              <ConnDots c={o.connections} />
            </div>
          )}
        />
      )}
    </>
  );
}
