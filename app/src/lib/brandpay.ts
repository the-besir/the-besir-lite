'use client';

/**
 * 토스 브랜드페이 결제수단 등록 (카드 · 계좌). 결제는 서버가 등록된 수단으로 자동결제한다.
 * 흐름: addPaymentMethod() → 토스가 /billing/brandpay/callback 을 부름 → 서버가 토큰 · 카드 보관
 * TOSS_CLIENT_KEY(브랜드페이용 API 개별 연동 키, test_ck_ / live_ck_)는 /billing/brandpay/key 에서 받는다 (Vercel 또는 서버 환경변수).
 * 키가 없으면 결제 준비 중으로 본다
 * (서버도 토스 키가 없으면 개발용 가짜 결제).
 */
type BrandPay = { addPaymentMethod: () => Promise<unknown>; openSettings: () => Promise<unknown> };
type TossPaymentsFn = (clientKey: string) => { brandpay: (p: { customerKey: string; redirectUrl?: string }) => BrandPay };

// 토스 v2 표준 SDK (계약 때 개발자센터 안내와 다시 맞춰 볼 것)
const SDK_URL = 'https://js.tosspayments.com/v2/standard';
let loading: Promise<TossPaymentsFn> | null = null;

function loadSdk(): Promise<TossPaymentsFn> {
  const w = window as unknown as { TossPayments?: TossPaymentsFn };
  if (w.TossPayments) return Promise.resolve(w.TossPayments);
  loading ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = SDK_URL;
    s.async = true;
    s.onload = () => (w.TossPayments ? ok(w.TossPayments) : no(new Error('결제 모듈을 불러오지 못했어요')));
    s.onerror = () => {
      loading = null;
      no(new Error('결제 모듈을 불러오지 못했어요. 인터넷 연결을 확인해 주세요'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

let keyP: Promise<string | null> | null = null;
function clientKey(): Promise<string | null> {
  keyP ??= fetch('/billing/brandpay/key', { cache: 'no-store' })
    .then((r) => (r.ok ? (r.json() as Promise<{ clientKey: string | null }>) : { clientKey: null }))
    .then((j) => j.clientKey)
    .catch(() => {
      keyP = null;
      return null;
    });
  return keyP;
}

/** 브랜드페이 키가 있는지 */
export const brandpayEnabled = async () => !!(await clientKey());

async function client(customerKey: string) {
  const key = await clientKey();
  if (!key) throw new Error('결제 준비 중이에요. 잠시 후 다시 시도해 주세요');
  const T = await loadSdk();
  return T(key).brandpay({ customerKey, redirectUrl: `${location.origin}/billing/brandpay/callback` });
}

/** 결제수단 등록 창을 띄운다. 사용자가 닫으면 오류 */
export async function addPaymentMethod(customerKey: string) {
  const bp = await client(customerKey);
  await bp.addPaymentMethod();
}

/** 결제수단 관리 창 (바꾸기 · 지우기) */
export async function openPaymentSettings(customerKey: string) {
  const bp = await client(customerKey);
  await bp.openSettings();
}
