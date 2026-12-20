import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { devAuth, env } from '../common/env';
import { fetchJson } from '../common/http';

const BASE = 'https://api.tosspayments.com';

export interface TossPayment {
  paymentKey: string;
  orderId: string;
  status: string;
  totalAmount?: number;
  receipt?: { url?: string } | null;
  failure?: { code?: string; message?: string } | null;
}

export interface BrandpayMethod {
  methodKey: string;
  brand: string;
  last4: string;
}

/**
 * 토스페이먼츠 브랜드페이 (docs/PLAN.md 10장). 시크릿 키는 TOSS_SECRET_KEY.
 * 키가 없고 AUTH_DEV=on 이면 결제를 흉내 낸다(화면 개발용). 운영에서 키가 없으면 결제를 막는다.
 */
@Injectable()
export class TossClient {
  get enabled() {
    return !!env('TOSS_SECRET_KEY');
  }

  get fake() {
    return !this.enabled && devAuth();
  }

  private auth() {
    const k = env('TOSS_SECRET_KEY');
    if (!k) throw new ServiceUnavailableException('결제 설정이 안 되어 있어요 (TOSS_SECRET_KEY).');
    return `Basic ${Buffer.from(`${k}:`).toString('base64')}`;
  }

  private call<T>(path: string, init: { method?: string; body?: unknown; bearer?: string } = {}) {
    return fetchJson<T>(`${BASE}${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: {
        authorization: init.bearer ? `Bearer ${init.bearer}` : this.auth(),
        'content-type': 'application/json',
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      label: '토스페이먼츠',
    });
  }

  /** 결제수단 등록 확인: 브랜드페이 인가 코드 → 고객 토큰 → 등록된 카드 */
  async authorize(customerKey: string, code: string): Promise<{ accessToken: string; method: BrandpayMethod | null }> {
    if (this.fake) return { accessToken: 'dev', method: { methodKey: `dev-${customerKey}`, brand: '테스트카드', last4: '4242' } };
    const tk = await this.call<{ accessToken: string }>('/v1/brandpay/authorizations/access-token', {
      body: { grantType: 'AuthorizationCode', customerKey, code },
    });
    // 결제수단 목록: GET /v1/brandpay/payments/methods/{customerKey} (Basic) → { selectedMethodId, cards: [{ methodKey, status, ... }] }
    //  카드 이름 · 번호 칸 이름은 문서에 없어 여러 이름을 받아 둔다 (계약 뒤 실제 응답으로 확인)
    type Card = { id?: string; methodId?: string; methodKey: string; status?: string; cardName?: string; issuerName?: string; cardNumber?: string; maskedCardNumber?: string };
    const m = await this.call<{ selectedMethodId?: string | null; cards?: Card[] }>(`/v1/brandpay/payments/methods/${encodeURIComponent(customerKey)}`).catch(
      () => ({ selectedMethodId: null, cards: [] as Card[] }),
    );
    const live = (m.cards ?? []).filter((x) => !x.status || x.status === 'ENABLED');
    const picked = live.find((x) => m.selectedMethodId && (x.id === m.selectedMethodId || x.methodId === m.selectedMethodId)) ?? live[0];
    const c = picked;
    return {
      accessToken: tk.accessToken,
      method: c ? { methodKey: c.methodKey, brand: c.cardName ?? c.issuerName ?? '카드', last4: (c.cardNumber ?? c.maskedCardNumber ?? '').replace(/\D/g, '').slice(-4) || '****' } : null,
    };
  }

  /**
   * 등록된 결제수단으로 정기결제 승인.
   * 브랜드페이 자동결제: POST /v1/brandpay/payments (Basic). 토스 리스크 검토 · 추가 계약 뒤에만 쓸 수 있다.
   *  필수: customerKey · methodKey · amount · orderId · orderName · cultureExpense · taxFreeAmount
   */
  async charge(d: { customerKey: string; methodKey: string; amount: number; orderId: string; orderName: string }): Promise<TossPayment> {
    if (this.fake)
      return { paymentKey: `dev_${d.orderId}`, orderId: d.orderId, status: 'DONE', totalAmount: d.amount, receipt: null };
    return this.call<TossPayment>('/v1/brandpay/payments', { body: { ...d, cultureExpense: false, taxFreeAmount: 0 } });
  }

  /** 웹훅을 믿지 않고 토스에 다시 물어 확인한다 */
  getPayment(paymentKey: string) {
    return this.call<TossPayment>(`/v1/payments/${encodeURIComponent(paymentKey)}`);
  }

  cancel(paymentKey: string, reason: string) {
    return this.call<TossPayment>(`/v1/payments/${encodeURIComponent(paymentKey)}/cancel`, { body: { cancelReason: reason } });
  }
}
