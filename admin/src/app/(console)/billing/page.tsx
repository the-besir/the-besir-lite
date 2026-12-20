'use client';

import { useState } from 'react';
import { PLANS, type Payment, type PlanKey } from '@lite/shared';
import { Badge, Card, CardHeader, Segmented, SegmentBar, Skeleton, StatTile } from '@lite/ui';
import { DataTable, PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { dateTime, won, wonShort } from '@/lib/fmt';
import { useQuery } from '@/lib/query';

const PAY: Record<Payment['status'], { label: string; tone: 'ok' | 'bad' | 'neutral' }> = {
  paid: { label: '완료', tone: 'ok' },
  failed: { label: '실패', tone: 'bad' },
  refunded: { label: '환불', tone: 'neutral' },
};

// 요금제 색: 같은 보라 계열 밝기 단계 (크기 순서)
const PLAN_COLOR: Record<PlanKey, string> = { free: '#c9c6f3', basic: '#9d94ef', pro: '#5b4de6', plus: '#3a2db0' };

export default function BillingPage() {
  const [status, setStatus] = useState<'all' | Payment['status']>('all');
  const { data: pays } = useQuery(`payments:${status}`, () => api.payments(status));
  const { data: all } = useQuery('payments:all', () => api.payments('all'));
  const { data: owners } = useQuery('owners:::', () => api.owners({}));

  const nameOf = (id: string) => owners?.find((o) => o.id === id)?.name ?? '-';
  const month = new Date().toISOString().slice(0, 7);
  const thisMonth = all?.filter((p) => p.paidAt.startsWith(month)) ?? [];
  const paid = thisMonth.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0);
  const failed = all?.filter((p) => p.status === 'failed') ?? [];
  const byPlan = (['free', 'basic', 'pro', 'plus'] as PlanKey[]).map((k) => ({ key: k, label: PLANS[k].name, value: owners?.filter((o) => o.plan === k).length ?? 0, color: PLAN_COLOR[k] }));

  return (
    <>
      <PageTitle title="구독 · 결제" desc="토스 브랜드페이 정기 결제" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="이번 달 결제" value={wonShort(paid)} unit="원" />
        <StatTile label="이번 달 건수" value={thisMonth.length} unit="건" />
        <StatTile label="결제 실패" value={failed.length} unit="건" goodWhenUp={false} />
        <StatTile label="결제 중 사장님" value={owners?.filter((o) => o.status === 'active').length ?? '-'} unit="명" />
      </div>

      <Card className="mt-4 p-5">
        <CardHeader className="p-0!" title="요금제별 사장님" sub={owners ? `${owners.length}명` : undefined} />
        <SegmentBar className="mt-4" height={12} parts={byPlan} />
      </Card>

      <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">결제 내역</h2>
        <Segmented
          size="sm"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: '전체' },
            { value: 'paid', label: '완료' },
            { value: 'failed', label: '실패', count: failed.length },
            { value: 'refunded', label: '환불' },
          ]}
        />
      </div>
      {!pays ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : (
        <DataTable
          rows={pays}
          rowKey={(p) => p.id}
          cols={[
            { label: '날짜', cell: (p) => <span className="tabular text-ink-2">{dateTime(p.paidAt)}</span> },
            { label: '사장님', cell: (p) => <span className="font-medium">{nameOf(p.userId)}</span> },
            { label: '요금제', cell: (p) => PLANS[p.plan].name },
            { label: '금액', cell: (p) => won(p.amount), align: 'right' },
            { label: '상태', cell: (p) => <Badge tone={PAY[p.status].tone}>{PAY[p.status].label}</Badge> },
          ]}
          mobile={(p) => (
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-medium">
                  {nameOf(p.userId)} <span className="text-sm font-normal text-ink-3">· {PLANS[p.plan].name}</span>
                </div>
                <div className="text-xs text-ink-3 tabular">{dateTime(p.paidAt)}</div>
              </div>
              <div className="text-right">
                <div className="font-semibold tabular">{won(p.amount)}</div>
                <Badge tone={PAY[p.status].tone}>{PAY[p.status].label}</Badge>
              </div>
            </div>
          )}
        />
      )}
    </>
  );
}
