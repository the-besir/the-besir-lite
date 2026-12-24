'use client';

import { isPaidPlan, type Me, type Store } from '@lite/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { api } from './api';
import { invalidate, useQuery } from './query';

interface AppCtx {
  me: Me | undefined;
  stores: Store[];
  store: Store | undefined;
  storeId: string | null;
  setStoreId: (id: string) => void;
  loading: boolean;
  refresh: () => void;
  /** 처음 시작 튜토리얼을 보여 줄지 (마치지 않았고 건너뛰지도 않음) */
  setupOpen: boolean;
  /** 튜토리얼 건너뛰기 · 다시 보기 (이 기기에 기억) */
  skipSetup: (skip: boolean) => void;
}

const Ctx = createContext<AppCtx | null>(null);
const KEY = 'lite.store';
/** 튜토리얼 중에도 열 수 있는 화면 (인스타 · 스레드 로그인에서 돌아오는 곳, 네이버 인증 이어 하기) */
const SETUP_OK = ['/settings/connections', '/settings/billing'];
/** 결제 전에도 열 수 있는 화면 */
const UNPAID_OK = ['/settings/plan', '/settings/billing', '/settings/notifications'];

export function AppProvider({ children }: { children: ReactNode }) {
  const me = useQuery('me', () => api.me());
  const stores = useQuery('stores', () => api.stores());
  const [storeId, setId] = useState<string | null>(null);
  const router = useRouter();
  const path = usePathname();
  const uid = me.data?.id;
  const [skipped, setSkipped] = useState(false);
  useEffect(() => {
    if (uid) setSkipped(localStorage.getItem(`lite.setup-skip:${uid}`) === '1');
  }, [uid]);
  const skipSetup = useCallback(
    (skip: boolean) => {
      if (uid) skip ? localStorage.setItem(`lite.setup-skip:${uid}`, '1') : localStorage.removeItem(`lite.setup-skip:${uid}`);
      setSkipped(skip);
    },
    [uid],
  );
  const setupOpen = !!me.data?.setup && !me.data.setup.done && !skipped;

  // 순서: 가입 정보(이름 · 성별 · 연령대 · 연락처) → 처음 시작 튜토리얼(홈, 건너뛸 수 있음) → 체험 5일 → 결제(요금제 화면).
  // 튜토리얼을 보는 중에는 홈과 그 단계에 필요한 화면만, 체험이 끝나고 결제 전이면 설정 · 요금제 · 결제수단 · 알림만 열린다 (서버도 402 로 막는다)
  useEffect(() => {
    const m = me.data;
    if (!m) return;
    const under = (list: string[]) => list.some((p) => path === p || path.startsWith(p + '/'));
    if (!m.profileComplete || !m.termsAgreed) router.replace('/signup');
    else if (setupOpen) {
      if (path !== '/' && path !== '/settings' && !under(SETUP_OK)) router.replace('/');
    } else if (m.role !== 'OPERATOR' && !isPaidPlan(m.subscription?.plan)) {
      if (path !== '/settings' && !under(UNPAID_OK)) router.replace('/settings/plan');
    }
  }, [me.data, router, path, setupOpen]);

  useEffect(() => {
    const list = stores.data;
    if (!list?.length) return;
    const saved = typeof window !== 'undefined' ? localStorage.getItem(KEY) : null;
    setId((cur) => (cur && list.some((s) => s.id === cur) ? cur : saved && list.some((s) => s.id === saved) ? saved : list[0].id));
  }, [stores.data]);

  const setStoreId = useCallback((id: string) => {
    localStorage.setItem(KEY, id);
    setId(id);
  }, []);

  const value = useMemo<AppCtx>(
    () => ({
      me: me.data,
      stores: stores.data ?? [],
      store: stores.data?.find((s) => s.id === storeId),
      storeId,
      setStoreId,
      loading: me.loading || stores.loading,
      refresh: () => {
        invalidate('me');
        invalidate('stores');
      },
      setupOpen,
      skipSetup,
    }),
    [me.data, me.loading, stores.data, stores.loading, storeId, setStoreId, setupOpen, skipSetup],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error('AppProvider 밖에서 useApp');
  return c;
}
