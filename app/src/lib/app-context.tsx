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
}

const Ctx = createContext<AppCtx | null>(null);
const KEY = 'lite.store';
/** 결제 전에도 열 수 있는 화면 */
const UNPAID_OK = ['/settings/plan', '/settings/billing', '/settings/notifications'];

export function AppProvider({ children }: { children: ReactNode }) {
  const me = useQuery('me', () => api.me());
  const stores = useQuery('stores', () => api.stores());
  const [storeId, setId] = useState<string | null>(null);
  const router = useRouter();
  const path = usePathname();

  // 가입 정보(이름 · 성별 · 연령대 · 연락처)가 빠졌으면 그것부터, 결제 전이면 요금제부터, 매장이 없으면 네이버 연결부터.
  // 결제 전에는 설정 · 요금제 · 결제 화면만 열 수 있다 (무료 요금제 없음, 서버도 402 로 막는다)
  useEffect(() => {
    if (me.data && !me.data.profileComplete) router.replace('/signup');
    else if (me.data && me.data.role !== 'OPERATOR' && !isPaidPlan(me.data.subscription?.plan)) {
      if (path !== '/settings' && !UNPAID_OK.some((p) => path === p || path.startsWith(p + '/'))) router.replace('/settings/plan');
    } else if (stores.data && stores.data.length === 0) router.replace('/onboarding');
  }, [me.data, stores.data, router, path]);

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
    }),
    [me.data, me.loading, stores.data, stores.loading, storeId, setStoreId],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error('AppProvider 밖에서 useApp');
  return c;
}
