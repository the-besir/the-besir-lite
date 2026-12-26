'use client';

/**
 * 주문서: 고른 요금제 · 결제 주기 · 금액을 확인하고 등록한 카드로 결제 (나이스페이먼츠 정기결제).
 * 카드가 없으면 나이스 카드 등록 창을 먼저 띄우고, 등록이 끝나 이 화면으로 돌아오면(?card=ok) 결제하기를 다시 누른다.
 */
import { PLAN_KEYS, PLANS, won, type PlanKey } from '@lite/shared';
import { CheckBox, Button, Card, Segmented, useToast, CreditCard } from '@lite/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { PageHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { useApp } from '@/lib/app-context';
import { billingReady, registerCard, useCardReturn } from '@/lib/nicepay';
import { useBridge } from '@/lib/bridge';
import { invalidate, useQuery } from '@/lib/query';

export default function CheckoutPage() {
  return (
    <Suspense>
      <Checkout />
    </Suspense>
  );
}

function Checkout() {
  const sp = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const bridge = useBridge();
  const { me, refresh } = useApp();
  const subQ = useQuery('subscription', () => api.subscription());
  const sub = subQ.data ?? me?.subscription;
  const q = sp.get('plan') as PlanKey | null;
  const plan: PlanKey = q && PLAN_KEYS.includes(q) ? q : PLAN_KEYS[0];
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>(sp.get('cycle') === 'yearly' ? 'yearly' : 'monthly');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);

  const p = PLANS[plan];
  const price = cycle === 'yearly' ? p.yearly : p.monthly;
  const list = cycle === 'yearly' ? p.monthly * 12 : p.monthly;
  const discount = list - price;
  const period = cycle === 'yearly' ? '1년' : '1개월';

  useCardReturn((ok, msg) => {
    invalidate('subscription');
    refresh();
    toast(ok ? '카드를 등록했어요. 동의 후 결제하기를 눌러 결제를 마쳐 주세요' : msg || '카드를 등록하지 못했어요', { tone: ok ? 'ok' : 'bad' });
  });

  async function pay() {
    setBusy(true);
    try {
      if (!sub?.card) {
        if (!(await billingReady()) || !me) throw new Error('결제 준비 중이에요. 잠시 후 다시 시도해 주세요');
        // 카드 등록 창 → 끝나면 이 주문서로 돌아온다 (같은 요금제 · 주기)
        await registerCard(`/settings/plan/checkout?plan=${plan}&cycle=${cycle}`);
        return;
      }
      await api.changePlan(plan, cycle);
      invalidate('subscription');
      invalidate('payments');
      refresh();
      toast(`결제가 끝났어요`, { tone: 'ok' });
      router.replace('/settings/plan');
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setBusy(false);
    }
  }

  if (bridge?.isApp)
    return (
      <div className="max-w-3xl lg:mx-auto">
        <PageHeader title="주문서" back="/settings/plan" />
        <Card className="text-center">
          <p className="text-base font-semibold">앱에서는 요금제를 바꿀 수 없어요</p>
        </Card>
      </div>
    );

  return (
    <div className="max-w-4xl lg:mx-auto">
      <PageHeader title="주문서" back="/settings/plan" />
      <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-5">
        <div className="flex min-w-0 flex-col lg:gap-5">
          <Card first>
            <h2 className="text-lg font-semibold">주문 상품</h2>
            <div className="mt-4 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-base font-medium">더비서 라이트 {cycle === 'yearly' ? '연간' : '월간'} 구독</p>
                <p className="mt-0.5 text-label text-ink-2">{p.tagline}</p>
              </div>
              <p className="shrink-0 text-base font-semibold tabular">{won(price)}</p>
            </div>
            <Segmented
              full
              className="mt-5"
              value={cycle}
              onChange={setCycle}
              options={[
                { value: 'monthly', label: '월간' },
                { value: 'yearly', label: '연간 · 2개월 할인' },
              ]}
            />
            <ul className="mt-5 flex flex-col gap-2 border-t border-line pt-5 text-sm text-ink-2">
              <li>
                결제한 날부터 {period} 쓸 수 있고, 같은 날 {cycle === 'yearly' ? '매년' : '매달'} 자동으로 결제돼요.
              </li>
              <li>결제하면 바로 유료 기능을 쓸 수 있어요. 실물 배송은 없어요.</li>
              <li>언제든 해지할 수 있고, 해지해도 결제한 기간이 끝날 때까지 쓸 수 있어요.</li>
            </ul>
          </Card>

          <Card>
            <h2 className="text-lg font-semibold">주문자 정보</h2>
            <dl className="mt-4 grid grid-cols-[72px_minmax(0,1fr)] gap-y-2 text-sm">
              <dt className="text-ink-2">이름</dt>
              <dd>{me?.name}</dd>
              <dt className="text-ink-2">이메일</dt>
              <dd className="truncate">{me?.email ?? '-'}</dd>
            </dl>
          </Card>

          <Card>
            <h2 className="text-lg font-semibold">결제수단</h2>
            <label className="mt-4 flex cursor-pointer items-center gap-3 rounded-2xl bg-card p-4 ring-2 ring-brand-mark ring-inset">
              <CreditCard className="size-5 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-base font-medium">신용 · 체크카드 자동결제</span>
                <span className="block text-label text-ink-2">{sub?.card ? `${sub.card.brand}${sub.card.last4 !== '****' ? ` •••• ${sub.card.last4}` : ''}` : '카드를 한 번 등록하면 다음부터 자동으로 결제돼요 (나이스페이먼츠)'}</span>
              </span>
              <input type="radio" name="method" checked readOnly className="size-5 shrink-0 accent-[var(--c-brand)]" />
            </label>
          </Card>
        </div>

        <Card className="lg:sticky lg:top-6">
          <h2 className="text-lg font-semibold">결제 금액</h2>
          <dl className="mt-4 flex flex-col gap-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-2">상품 금액</dt>
              <dd className="tabular">{won(list)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-2">할인</dt>
              <dd className="tabular">{discount ? `−${won(discount)}` : '0원'}</dd>
            </div>
            <div className="mt-2 flex items-baseline justify-between border-t border-line pt-4 font-semibold">
              <dt className="text-base">총 결제 금액</dt>
              <dd className="text-xl tabular">{won(price)}</dd>
            </div>
          </dl>
          <p className="mt-1 text-right text-xs text-ink-2">부가세 포함</p>

          <button type="button" role="checkbox" aria-checked={agree} onClick={() => setAgree((v) => !v)} className="mt-6 flex w-full items-start gap-3 text-left">
            <CheckBox on={agree} className="mt-0.5" />
            <span className="min-w-0 flex-1 text-sm font-medium">주문 내용과 구매 조건을 확인했으며, 결제 진행에 동의합니다. (필수)</span>
          </button>
          <p className="mt-2 pl-8 text-xs text-ink-2">
            <Link href="/terms" className="underline underline-offset-2">
              이용약관
            </Link>{' '}
            ·{' '}
            <Link href="/refund" className="underline underline-offset-2">
              환불 정책
            </Link>{' '}
            · 정기결제(자동결제)에 동의하게 돼요.
          </p>
          <Button className="mt-5" block size="lg" disabled={!agree || !sub} loading={busy} onClick={pay}>
            {won(price)} 결제하기
          </Button>
        </Card>
      </div>
    </div>
  );
}
