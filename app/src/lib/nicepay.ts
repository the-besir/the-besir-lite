'use client';

import { useEffect } from 'react';
import { api } from '@/lib/api';

/**
 * 나이스페이먼츠 정기결제 카드 등록 (빌링 결제창).
 * 흐름: registerCard(next) → 서버가 서명한 주문번호를 받아 결제창을 띄움 → 카드 인증이 끝나면 나이스가
 *   /billing/nice/return 으로 POST → 서버가 빌키를 확정 · 보관 → next 주소로 ?card=ok (또는 ?card=fail&msg=) 로 돌아온다.
 * 카드 번호는 나이스 결제창에서만 입력하고 우리는 받지 않는다. 결제는 서버가 빌키로 한다.
 */
type Authnice = { requestPay: (p: Record<string, unknown>) => void };

const SDK_URL = 'https://pay.nicepay.co.kr/v1/js/';
let loading: Promise<Authnice> | null = null;

function loadSdk(): Promise<Authnice> {
  const w = window as unknown as { AUTHNICE?: Authnice };
  if (w.AUTHNICE) return Promise.resolve(w.AUTHNICE);
  loading ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = SDK_URL;
    s.async = true;
    s.onload = () => (w.AUTHNICE ? ok(w.AUTHNICE) : no(new Error('결제 모듈을 불러오지 못했어요')));
    s.onerror = () => {
      loading = null;
      no(new Error('결제 모듈을 불러오지 못했어요. 인터넷 연결을 확인해 주세요'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

let readyP: Promise<boolean> | null = null;
/** 결제 준비가 됐는지 (서버에 나이스 키가 있는지) */
export function billingReady(): Promise<boolean> {
  readyP ??= api.billingReady().then((r) => r.ready).catch(() => {
    readyP = null;
    return false;
  });
  return readyP;
}

/** 돌아올 주소: 우리 사이트 안의 경로만 (큰따옴표는 나이스 mallReserved 에 못 쓴다) */
const safeNext = (next: string) => (next.startsWith('/') && !next.startsWith('//') ? next.replace(/"/g, '') : '/settings/billing').slice(0, 400);

/**
 * 카드 등록 창을 띄운다. 성공하면 페이지가 나이스 → 우리 사이트로 넘어가므로 돌아오지 않고,
 * 창에서 오류가 나면 오류를 던진다 (사용자가 닫은 경우 포함).
 */
export async function registerCard(next: string): Promise<void> {
  const s = await api.startCard();
  const back = safeNext(next);
  if (s.fake) {
    // 개발용 가짜 결제: 나이스 대신 돌아오는 주소로 바로 보낸다
    const f = document.createElement('form');
    f.method = 'POST';
    f.action = '/billing/nice/return';
    const v: Record<string, string> = { authResultCode: '0000', tid: `dev${Date.now()}`, orderId: s.orderId, amount: '0', isBill: 'Y', mallReserved: back };
    for (const [k, val] of Object.entries(v)) {
      const i = document.createElement('input');
      i.type = 'hidden';
      i.name = k;
      i.value = val;
      f.appendChild(i);
    }
    document.body.appendChild(f);
    f.submit();
    return;
  }
  const N = await loadSdk();
  await new Promise<void>((_, no) => {
    N.requestPay({
      clientId: s.clientId,
      method: 'card',
      isBill: 'Y',
      amount: 0,
      orderId: s.orderId,
      goodsName: s.goodsName,
      mallReserved: back,
      returnUrl: `${location.origin}/billing/nice/return`,
      fnError: (r: { errorMsg?: string }) => no(new Error(r?.errorMsg || '카드 등록을 마치지 못했어요')),
    });
  });
}

/** 카드 등록에서 돌아왔을 때(?card=ok|fail) 알려 주고 주소를 정리한다 */
export function useCardReturn(on: (ok: boolean, msg: string) => void) {
  useEffect(() => {
    const u = new URL(location.href);
    const r = u.searchParams.get('card');
    if (!r) return;
    const msg = u.searchParams.get('msg') ?? '';
    u.searchParams.delete('card');
    u.searchParams.delete('msg');
    history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
    on(r === 'ok', msg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
