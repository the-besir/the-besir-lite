'use client';

/**
 * 처음 시작 튜토리얼 (홈). 카드 등록 · 네이버 · 인스타그램 · 스레드를 아무 순서로나 한다 (잠금 없음).
 * '건너뛰고 둘러보기'로 언제든 넘어갈 수 있다 (app-context.skipSetup). 가입하면 5일 체험이라 카드 없이도 모든 기능을 쓴다.
 * 카드는 등록만 하고 결제는 하지 않는다. 결제는 요금제 화면에서.
 */
import type { SetupChannel, SetupState } from '@lite/shared';
import { Badge, Card, Meter, Button, ChannelIcon, cn, useToast, CreditCard, Loader, Lock } from '@lite/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from '@/lib/app-context';
import { registerCard, useCardReturn } from '@/lib/nicepay';
import { useBridge } from '@/lib/bridge';
import { invalidate } from '@/lib/query';

type StepKey = 'card' | 'naver' | 'ig' | 'th';
type Status = 'done' | 'now' | 'wait' | 'locked';

const STEPS: { key: StepKey; title: string; sub: string }[] = [
  { key: 'card', title: '카드 등록', sub: '정기결제에 쓸 카드를 등록해요. 지금은 결제되지 않아요.' },
  { key: 'naver', title: '네이버 스마트플레이스 연결', sub: '관리 중인 매장을 자동으로 불러오고 리뷰를 모아요.' },
  { key: 'ig', title: '인스타그램 연결', sub: '댓글을 모으고 게시글을 올려요. 프로페셔널(비즈니스) 계정이어야 해요.' },
  { key: 'th', title: '스레드 연결', sub: '댓글을 모으고 게시글을 올려요.' },
];

const chDone = (c: SetupChannel) => c === 'connected';

function statusOf(s: SetupState): Record<StepKey, Status> {
  const order: [StepKey, boolean][] = [
    ['card', s.card],
    ['naver', chDone(s.naver)],
    ['ig', chDone(s.ig)],
    ['th', chDone(s.th)],
  ];
  const out = {} as Record<StepKey, Status>;
  // 순서 잠금 없음: 안 한 단계는 모두 바로 할 수 있다. 네이버는 맥미니가 로그인하는 동안 '기다리는 중'
  for (const [k, ok] of order) out[k] = ok ? 'done' : k === 'naver' && s.naver === 'connecting' ? 'wait' : 'now';
  return out;
}

export function SetupGuide({ setup }: { setup: SetupState }) {
  const { me, storeId, refresh, skipSetup } = useApp();
  const router = useRouter();
  const toast = useToast();
  const bridge = useBridge();
  const [busy, setBusy] = useState<StepKey | null>(null);
  const st = statusOf(setup);
  const doneCount = Object.values(st).filter((v) => v === 'done').length;
  // 앱에서는 카드를 등록할 수 없으니 강조는 그다음 단계부터
  const firstNow = (Object.keys(st) as StepKey[]).find((k) => st[k] === 'now' && !(k === 'card' && bridge?.isApp));

  // 네이버 연결은 맥미니가 처리해서 시간이 걸린다. 기다리는 동안 상태를 다시 묻는다
  useEffect(() => {
    if (setup.naver !== 'connecting') return;
    const t = setInterval(() => refresh(), 5000);
    return () => clearInterval(t);
  }, [setup.naver, refresh]);

  useCardReturn((ok, msg) => {
    invalidate('subscription');
    refresh();
    toast(ok ? '카드를 등록했어요' : msg || '카드를 등록하지 못했어요', { tone: ok ? 'ok' : 'bad' });
  });

  async function run(k: StepKey) {
    setBusy(k);
    try {
      if (k === 'card') {
        if (!me) return;
        // 나이스 카드 등록 창 → 끝나면 지금 화면으로 ?card=ok 로 돌아온다
        await registerCard(location.pathname);
        return;
      } else if (k === 'naver') {
        router.push(setup.naver === 'action' ? '/settings/connections' : '/onboarding');
      } else {
        if (!storeId) throw new Error('네이버 연결을 먼저 마쳐 주세요');
        const r = await api.oauthStart(k, storeId);
        if (r.url) location.href = r.url;
        else refresh();
      }
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="max-w-2xl lg:mx-auto">
      <div className="mb-5 pt-2 lg:mb-8 lg:pt-0">
        <p className="text-sm text-ink-2">{me?.name ?? '사장'}님, 환영해요</p>
        <h1 className="mt-1 text-2xl font-semibold lg:text-3xl">시작하려면 4단계만 마쳐 주세요</h1>
        <p className="mt-2 text-sm text-ink-2">연결하면 리뷰 · 댓글을 모아 오고 게시글을 올려요. 나중에 해도 돼요.</p>
        <div className="mt-5 flex items-center gap-3">
          <Meter value={doneCount} max={4} className="flex-1" />
          <span className="text-label font-medium tabular">{doneCount} / 4</span>
        </div>
      </div>

      <ol className="flex flex-col gap-2 lg:gap-3">
        {STEPS.map((s, i) => {
          const v = st[s.key];
          const appCard = s.key === 'card' && bridge?.isApp;
          const now = v === 'now' || v === 'wait';
          return (
            <li key={s.key} className={cn('rounded-2xl p-4 lg:p-5', now ? 'bg-card ring-2 ring-brand-mark ring-inset' : 'bg-block')}>
              <div className="flex items-start gap-3">
                {s.key === 'card' ? (
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted">
                    <CreditCard className="size-5" />
                  </span>
                ) : (
                  <ChannelIcon channel={s.key} size={40} />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-ink-2">{i + 1}단계</p>
                  <p className={cn('text-base font-semibold', v === 'locked' && 'text-ink-2')}>{s.title}</p>
                  <p className="mt-1 text-sm text-ink-2">
                    {v === 'wait'
                      ? '네이버에 로그인하는 중이에요. 1~2분 걸려요.'
                      : s.key === 'naver' && setup.naver === 'action'
                        ? '인증이 더 필요해요. 눌러서 이어서 해 주세요.'
                        : appCard
                          ? '앱에서는 카드를 등록할 수 없어요.'
                          : s.sub}
                  </p>
                </div>
                {v === 'done' ? (
                  <Badge tone="ok" dot>
                    완료
                  </Badge>
                ) : v === 'locked' ? (
                  <Lock className="size-5 shrink-0 text-ink-3" aria-label="앞 단계를 먼저 해 주세요" />
                ) : v === 'wait' ? (
                  <Loader className="size-5 shrink-0 animate-spin text-ink-2" />
                ) : null}
              </div>
              {v === 'now' && !appCard && (
                <Button block className="mt-4" loading={busy === s.key} onClick={() => run(s.key)}>
                  {s.key === 'card' ? '카드 등록하기' : s.key === 'naver' && setup.naver === 'action' ? '이어서 하기' : '연결하기'}
                </Button>
              )}
            </li>
          );
        })}
      </ol>

      <Button className="mt-6" block size="lg" variant="secondary" onClick={() => skipSetup(true)}>
        건너뛰고 둘러보기
      </Button>
      <p className="mt-2 text-center text-xs text-ink-2">대시보드에서 언제든 다시 이어 할 수 있어요.</p>
    </div>
  );
}

/** 튜토리얼을 건너뛴 뒤 홈 위에 보이는 '연결 이어 하기' */
export function SetupResume({ setup }: { setup: SetupState }) {
  const { skipSetup } = useApp();
  const left = [setup.card, chDone(setup.naver), chDone(setup.ig), chDone(setup.th)].filter((v) => !v).length;
  if (!left) return null;
  return (
    <Card className="mb-5 flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold">연결이 {left}개 남았어요</p>
        <p className="mt-0.5 text-label text-ink-2">네이버 · 인스타 · 스레드를 연결하면 리뷰와 댓글을 모아 와요.</p>
      </div>
      <Button size="sm" onClick={() => skipSetup(false)}>
        이어 하기
      </Button>
    </Card>
  );
}
