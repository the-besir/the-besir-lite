'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { ArrowLeft, Mail, Phone, Store as StoreIcon } from 'lucide-react';
import { ago, CHANNELS, planOf, PLANS } from '@lite/shared';
import { Avatar, Badge, Button, Card, CardHeader, ChannelIcon, Skeleton } from '@lite/ui';
import { api } from '@/lib/api';
import { CONN_STATUS, dateTime, SUB_STATUS, won } from '@/lib/fmt';
import { invalidate, useQuery } from '@/lib/query';

export default function OwnerDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data } = useQuery(`owner:${id}`, () => api.owner(id));
  const [resetting, setResetting] = useState(false);
  async function reset() {
    if (!confirm('이 사장님 구독을 결제 전으로 돌릴까요? 결제 기록과 등록한 결제수단은 그대로 남아요.')) return;
    setResetting(true);
    try {
      await api.resetSubscription(id);
      invalidate(`owner:${id}`);
    } catch (e) {
      alert(e instanceof Error ? e.message : '바꾸지 못했어요');
    } finally {
      setResetting(false);
    }
  }

  return (
    <>
      <Link href="/owners" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-3 hover:text-ink">
        <ArrowLeft className="size-4" /> 사장님 목록
      </Link>
      {!data ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="flex flex-col gap-4">
            <Card className="p-5">
              <div className="flex items-center gap-3">
                <Avatar name={data.owner.name} size={48} />
                <div>
                  <div className="text-lg font-bold">{data.owner.name}</div>
                  <div className="text-xs text-ink-3">가입 {dateTime(data.owner.createdAt)}</div>
                </div>
              </div>
              <ul className="mt-4 flex flex-col gap-2 text-sm text-ink-2">
                <li className="flex items-center gap-2">
                  <Mail className="size-4 text-ink-3" /> {data.owner.email ?? '-'}
                </li>
                <li className="flex items-center gap-2">
                  <Phone className="size-4 text-ink-3" /> {data.owner.phone ?? '-'}
                </li>
              </ul>
            </Card>
            <Card className="p-5">
              <CardHeader className="p-0!" title="구독" />
              <div className="mt-3 flex items-center gap-2">
                <span className="text-xl font-bold">{planOf(data.owner.plan).name}</span>
                <Badge tone={SUB_STATUS[data.owner.status].tone}>{SUB_STATUS[data.owner.status].label}</Badge>
              </div>
              <div className="mt-1 text-sm text-ink-3">월 {won(planOf(data.owner.plan).monthly)} · 마지막 사용 {data.owner.lastActiveAt ? ago(data.owner.lastActiveAt) : '-'}</div>
              {data.owner.plan !== 'free' && (
                <Button size="sm" variant="secondary" className="mt-3" loading={resetting} onClick={reset}>
                  결제 전으로 돌리기 (시험용)
                </Button>
              )}
              <div className="mt-4 border-t border-line pt-3">
                <div className="mb-2 text-xs font-medium text-ink-3">결제 내역</div>
                {data.payments.length ? (
                  <ul className="flex flex-col gap-2 text-sm">
                    {data.payments.map((p) => (
                      <li key={p.id} className="flex items-center justify-between">
                        <span className="text-ink-2">{dateTime(p.paidAt).slice(0, 10)}</span>
                        <span className="flex items-center gap-2">
                          <span className="tabular">{won(p.amount)}</span>
                          <Badge tone={p.status === 'paid' ? 'ok' : p.status === 'failed' ? 'bad' : 'neutral'}>{p.status === 'paid' ? '완료' : p.status === 'failed' ? '실패' : '환불'}</Badge>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-ink-3">없어요</p>
                )}
              </div>
            </Card>
          </div>

          <div className="flex flex-col gap-4 lg:col-span-2">
            {data.stores.map((s) => (
              <Card key={s.id} className="p-5">
                <div className="flex items-start gap-3">
                  <span className="grid size-10 place-items-center rounded-xl bg-brand-soft text-brand">
                    <StoreIcon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{s.name}</div>
                    <div className="text-xs text-ink-3">
                      {s.address} · 플레이스 {s.placeId ?? '-'}
                    </div>
                  </div>
                </div>
                <ul className="mt-4 grid gap-2 sm:grid-cols-3">
                  {data.connections
                    .filter((c) => c.storeId === s.id)
                    .map((c) => (
                      <li key={c.id} className="flex items-center gap-2.5 rounded-xl border border-line px-3 py-2.5">
                        <ChannelIcon channel={c.channel} size={28} />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium">{CHANNELS[c.channel].short}</div>
                          <div className="truncate text-xs text-ink-3">{c.error ?? c.account ?? '연결 안 함'}</div>
                        </div>
                        <Badge tone={CONN_STATUS[c.status].tone} dot>
                          {CONN_STATUS[c.status].label}
                        </Badge>
                      </li>
                    ))}
                </ul>
              </Card>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
