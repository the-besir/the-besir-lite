'use client';

import { planOf, PLANS, won } from '@lite/shared';
import { Badge, Button, Card, useToast } from '@lite/ui';
import { CreditCard, ExternalLink, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { useApp } from '@/lib/app-context';
import { billingReady, registerCard, useCardReturn } from '@/lib/nicepay';
import { useBridge } from '@/lib/bridge';
import { invalidate, useQuery } from '@/lib/query';

/**
 * 결제수단 (나이스페이먼츠 정기결제 카드) · 결제 내역.
 * 카드 등록 · 바꾸기는 나이스 결제창에서 하고, 끝나면 이 화면으로 ?card=ok 로 돌아온다 (lib/nicepay.ts).
 */
export default function BillingPage() {
  const { me, refresh } = useApp();
  const toast = useToast();
  const bridge = useBridge();
  const [busy, setBusy] = useState<'add' | 'remove' | null>(null);
  const subQ = useQuery('subscription', () => api.subscription());
  const sub = subQ.data ?? me?.subscription;
  const pays = useQuery('payments', () => api.payments());
  // 앱 심사(App Store 3.1.1 · Play 결제 정책): 앱 안에서는 결제수단 등록 · 바깥 결제 안내를 하지 않는다
  const inApp = bridge?.isApp;
  const ready = useQuery('billing-ready', () => billingReady()).data ?? false;

  useCardReturn((ok, msg) => {
    invalidate('subscription');
    refresh();
    toast(ok ? '카드를 등록했어요' : msg || '카드를 등록하지 못했어요', { tone: ok ? 'ok' : 'bad' });
  });

  async function add() {
    setBusy('add');
    try {
      await registerCard('/settings/billing');
    } catch (e) {
      const msg = (e as Error).message;
      if (msg && !/취소|cancel|close/i.test(msg)) toast(msg, { tone: 'bad' });
      setBusy(null);
    }
  }

  async function remove() {
    if (!confirm('등록한 카드를 지울까요?')) return;
    setBusy('remove');
    try {
      await api.removeCard();
      invalidate('subscription');
      refresh();
      toast('카드를 지웠어요', { tone: 'ok' });
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setBusy(null);
    }
  }

  const keeps = sub && (sub.status === 'active' || sub.status === 'past_due') && !sub.cancelAtPeriodEnd;

  if (!sub) return null;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="결제수단" sub="등록한 카드로 매달(연간은 매년) 자동결제해요" back="/settings" />

      <Card className="p-5 lg:p-6">
        {sub.card ? (
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-xl bg-brand-soft text-brand-ink">
              <CreditCard className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[16px] font-bold">{sub.card.brand}</p>
              {sub.card.last4 !== '****' && <p className="text-[13px] text-ink-3 tabular">•••• {sub.card.last4}</p>}
            </div>
            {sub.status === 'past_due' ? <Badge tone="bad">결제 실패</Badge> : <Badge tone="ok">사용 중</Badge>}
          </div>
        ) : (
          <div>
            <p className="text-[16px] font-bold">등록된 결제수단이 없어요</p>
            <p className="mt-1 text-sm text-ink-3">유료 요금제를 고르면 결제수단을 등록하고 바로 결제해요.</p>
          </div>
        )}

        {sub.status === 'past_due' && (
          <p className="mt-4 rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad">지난 결제가 실패했어요. 카드를 바꾸면 바로 다시 결제해요.</p>
        )}

        {inApp ? null : !ready ? (
          <p className="mt-5 border-t border-line pt-4 text-sm text-ink-3">결제 준비 중이에요. 잠시 후 다시 들러 주세요.</p>
        ) : (
          <div className="mt-5 flex flex-col gap-2 border-t border-line pt-4 sm:flex-row">
            <Button className="flex-1" variant={sub.card ? 'secondary' : undefined} loading={busy === 'add'} disabled={!!busy} onClick={add}>
              {sub.card ? <RefreshCw className="size-4" /> : <Plus className="size-4" />} {sub.card ? '카드 바꾸기' : '카드 등록'}
            </Button>
            {sub.card && !keeps && (
              <Button variant="outline" className="flex-1" loading={busy === 'remove'} disabled={!!busy} onClick={remove}>
                <Trash2 className="size-4" /> 카드 지우기
              </Button>
            )}
          </div>
        )}
        {!inApp && ready && (
          <p className="mt-3 text-xs leading-relaxed text-ink-3">
            카드는 나이스페이먼츠 결제창에서 등록하고, 카드 번호는 저희가 보관하지 않아요. 새 카드를 등록하면 전에 쓰던 카드는 지워져요.
            {keeps ? ' 구독 중에는 카드를 지울 수 없어요. 바꾸거나 먼저 해지해 주세요.' : ''}
          </p>
        )}
      </Card>

      <h2 className="mt-8 mb-3 text-[17px] font-bold">결제 내역</h2>
      {pays.data?.length ? (
        <Card className="divide-y divide-line">
          {pays.data.map((p) => (
            <div key={p.id} className="flex items-center gap-3 px-5 py-3.5 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {new Date(p.paidAt).toLocaleDateString('ko-KR')} · {planOf(p.plan).name}
              </span>
              <span className="font-semibold tabular">{won(p.amount)}</span>
              <Badge tone={p.status === 'paid' ? 'ok' : p.status === 'failed' ? 'bad' : 'neutral'}>
                {p.status === 'paid' ? '결제 완료' : p.status === 'failed' ? '실패' : '환불'}
              </Badge>
              {p.receiptUrl && !inApp && (
                <a href={p.receiptUrl} target="_blank" rel="noreferrer" className="text-ink-3 hover:text-ink" aria-label="영수증">
                  <ExternalLink className="size-4" />
                </a>
              )}
            </div>
          ))}
        </Card>
      ) : (
        <Card className="p-5 text-sm text-ink-3">아직 결제 내역이 없어요.</Card>
      )}
    </div>
  );
}
