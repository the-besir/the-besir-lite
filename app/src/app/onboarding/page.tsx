'use client';

/**
 * 처음 가입(또는 매장 추가): 매장 찾기 → 업종 → 첫 리뷰 분석 보기 → 네이버 연결 → 끝.
 * 연결 전에도 공개 리뷰로 AI 분석과 초안을 먼저 보여 준다 (docs/PLAN.md 5장).
 */
import { INDUSTRY_LABEL, type Industry, type Store } from '@lite/shared';
import { Button, Card, Input, Skeleton, cn } from '@lite/ui';
import { Check, ChevronLeft, MapPin, Search, Sparkles } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { ConnectSheet } from '@/components/connect-sheet';
import { Logo } from '@/components/logo';
import { api, type PlaceHit } from '@/lib/api';
import { invalidate, useQuery } from '@/lib/query';

export default function OnboardingPage() {
  return (
    <Suspense>
      <Onboarding />
    </Suspense>
  );
}

const STEPS = ['매장 찾기', '업종', '첫 분석', '네이버 연결'];

function Onboarding() {
  const router = useRouter();
  const adding = useSearchParams().get('add') === '1';
  const [step, setStep] = useState(0);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [place, setPlace] = useState<PlaceHit | null>(null);
  const [industry, setIndustry] = useState<Industry | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [creating, setCreating] = useState(false);
  const [connect, setConnect] = useState(false);
  // 검색에 안 나오면 직접 입력 (네이버 지도에 없는 가게 · 검색 키 없는 개발 환경)
  const [manual, setManual] = useState<{ name: string; address: string } | null>(null);

  useEffect(() => {
    if (!q.trim()) return setHits(null);
    setSearching(true);
    const t = setTimeout(async () => {
      setHits(await api.searchPlaces(q));
      setSearching(false);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  async function create() {
    if (!place || !industry) return;
    setCreating(true);
    try {
      const s = await api.createStore({ name: place.name, industry, address: place.address, placeId: place.placeId || null });
      localStorage.setItem('lite.store', s.id);
      invalidate('stores');
      setStore(s);
      setStep(2);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="pt-safe pb-safe mx-auto flex min-h-dvh max-w-lg flex-col px-5">
      <div className="flex h-14 items-center">
        {step > 0 && step < 3 ? (
          <button onClick={() => setStep((s) => s - 1)} className="-ml-2 flex size-10 items-center justify-center rounded-full text-ink-2" aria-label="뒤로">
            <ChevronLeft className="size-6" />
          </button>
        ) : (
          <Logo size={24} />
        )}
        <div className="ml-auto flex gap-1.5">
          {STEPS.map((s, i) => (
            <span key={s} className={cn('h-1.5 rounded-full transition-all', i <= step ? 'w-6 bg-brand' : 'w-1.5 bg-line-strong')} />
          ))}
        </div>
      </div>

      {step === 0 && (
        <div className="flex flex-1 flex-col pt-6">
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">{adding ? '추가할 매장을' : '사장님 매장을'} 찾아 주세요</h1>
          <p className="mt-2 text-[15px] text-ink-3">네이버 지도에 나오는 이름으로 검색해요</p>
          <div className="relative mt-6">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-ink-3" />
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="예: 온기식당 연남" className="pl-11" />
          </div>
          <div className="mt-3 flex flex-col gap-1">
            {searching && [0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}
            {!searching &&
              hits?.map((h) => (
                <button
                  key={h.placeId}
                  onClick={() => {
                    setPlace(h);
                    setStep(1);
                  }}
                  className={cn('flex items-center gap-3 rounded-xl px-3 py-3 text-left transition hover:bg-muted', place?.placeId === h.placeId && 'bg-brand-soft')}
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-ink-2">
                    <MapPin className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">{h.name}</span>
                    <span className="block truncate text-[13px] text-ink-3">
                      {h.category} · {h.address}
                    </span>
                  </span>
                </button>
              ))}
            {!searching && hits?.length === 0 && <p className="py-8 text-center text-sm text-ink-3">검색 결과가 없어요. 이름을 조금 바꿔 보세요.</p>}
          </div>
          {manual ? (
            <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-line bg-card p-4">
              <Input value={manual.name} onChange={(e) => setManual({ ...manual, name: e.target.value })} placeholder="가게 이름" autoFocus />
              <Input value={manual.address} onChange={(e) => setManual({ ...manual, address: e.target.value })} placeholder="주소 (예: 서울 마포구 망원로 1)" />
              <Button
                block
                disabled={!manual.name.trim() || !manual.address.trim()}
                onClick={() => {
                  setPlace({ placeId: '', name: manual.name.trim(), address: manual.address.trim(), category: '' });
                  setStep(1);
                }}
              >
                이 가게로 할게요
              </Button>
              <p className="text-xs text-ink-3">네이버 플레이스를 나중에 연결하면 리뷰를 가져올 수 있어요.</p>
            </div>
          ) : (
            hits !== null && (
              <button className="mt-4 self-center text-sm font-semibold text-brand" onClick={() => setManual({ name: q.trim(), address: '' })}>
                찾는 가게가 없어요 · 직접 입력
              </button>
            )
          )}
        </div>
      )}

      {step === 1 && place && (
        <div className="flex flex-1 flex-col pt-6">
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">어떤 가게인가요?</h1>
          <p className="mt-2 text-[15px] text-ink-3">{place.name} · AI 가 업종에 맞게 리뷰를 읽어요</p>
          <div className="mt-6 grid grid-cols-3 gap-2">
            {(Object.keys(INDUSTRY_LABEL) as Industry[]).map((k) => (
              <button key={k} onClick={() => setIndustry(k)} className={cn('h-14 rounded-xl border text-[14px] font-semibold transition', industry === k ? 'border-brand bg-brand-soft text-brand-ink ring-2 ring-brand/15' : 'border-line bg-card text-ink-2')}>
                {INDUSTRY_LABEL[k]}
              </button>
            ))}
          </div>
          <div className="mt-auto py-6">
            <Button size="lg" block disabled={!industry} loading={creating} onClick={create}>
              다음
            </Button>
          </div>
        </div>
      )}

      {step === 2 && store && <FirstLook store={store} onNext={() => setStep(3)} />}

      {step === 3 && store && (
        <div className="flex flex-1 flex-col pt-6">
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">
            네이버를 연결하면
            <br />
            앱에서 바로 답글을 달 수 있어요
          </h1>
          <ul className="mt-6 flex flex-col gap-3">
            {['새 리뷰가 오면 AI 가 답글을 먼저 써 둬요', '불만 리뷰는 바로 알림으로 알려 드려요', '고른 답글은 더비서가 대신 등록해요'].map((t) => (
              <li key={t} className="flex items-center gap-3 text-[15px] text-ink-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-ok-soft text-ok">
                  <Check className="size-4" strokeWidth={3} />
                </span>
                {t}
              </li>
            ))}
          </ul>
          <div className="mt-auto flex flex-col gap-2 py-6">
            <Button size="lg" block onClick={() => setConnect(true)}>
              네이버 연결하기
            </Button>
            <Button size="lg" block variant="ghost" onClick={() => router.push('/')}>
              나중에 할게요
            </Button>
          </div>
          <ConnectSheet
            open={connect}
            storeId={store.id}
            channel="naver"
            onClose={() => {
              setConnect(false);
              router.push('/');
            }}
          />
        </div>
      )}
    </div>
  );
}

function FirstLook({ store, onNext }: { store: Store; onNext: () => void }) {
  const q = useQuery(`inbox:${store.id}:first`, () => api.inbox(store.id, { status: 'all' }), { refreshMs: 4000 });
  const items = q.data?.items ?? [];
  const neg = items.filter((i) => i.ai.sentiment === 'neg').length;
  const sample = items.find((i) => i.drafts.length > 0);
  return (
    <div className="flex flex-1 flex-col pt-6">
      <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">
        최근 리뷰를
        <br />
        AI 가 읽어 {items.length || store.placeId ? '봤어요' : '드릴게요'}
      </h1>
      {!items.length && !store.placeId ? (
        <Card className="mt-6 flex flex-col items-center gap-3 p-8 text-center">
          <Sparkles className="size-8 text-brand" />
          <p className="text-[15px] font-semibold">네이버 플레이스를 연결하면 리뷰를 가져와요</p>
          <p className="text-[13px] text-ink-3">다음 단계에서 연결할 수 있어요. 인스타 · 스레드는 설정에서 연결해요.</p>
        </Card>
      ) : !items.length ? (
        <Card className="mt-6 flex flex-col items-center gap-3 p-8 text-center">
          <Sparkles className="size-8 animate-pulse text-brand" />
          <p className="text-[15px] font-semibold">공개된 리뷰를 가져오는 중이에요</p>
          <p className="text-[13px] text-ink-3">1~2분 걸릴 수 있어요. 기다리지 않고 넘어가도 괜찮아요.</p>
        </Card>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Card className="p-4">
              <p className="text-[13px] text-ink-3">가져온 리뷰</p>
              <p className="mt-1 text-2xl font-bold">{items.length}개</p>
            </Card>
            <Card className="p-4">
              <p className="text-[13px] text-ink-3">답하면 좋은 불만 리뷰</p>
              <p className="mt-1 text-2xl font-bold text-bad">{neg}개</p>
            </Card>
          </div>
          {sample && (
            <Card className="mt-3 p-4">
              <p className="text-[13px] font-semibold text-ink-3">{sample.author} 님 리뷰</p>
              <p className="mt-1 line-clamp-2 text-sm">{sample.body}</p>
              <div className="mt-3 rounded-xl bg-brand-soft/60 p-3">
                <p className="mb-1 flex items-center gap-1 text-xs font-bold text-brand">
                  <Sparkles className="size-3.5" /> AI 답글 초안
                </p>
                <p className="text-sm leading-relaxed">{sample.drafts[0]}</p>
              </div>
            </Card>
          )}
        </>
      )}
      <div className="mt-auto py-6">
        <Button size="lg" block onClick={onNext}>
          좋아요, 다음
        </Button>
      </div>
    </div>
  );
}
