import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { devAuth, env } from '../common/env';

/**
 * 나이스페이먼츠 정기결제 (빌링). https://github.com/nicepayments/nicepay-manual api/payment-subscribe.md
 *
 * 흐름: 빌링 결제창(JS, isBill=Y · amount=0) → returnUrl POST(authResultCode · tid · signature)
 *   → 10분 안에 빌키확정 POST /v1/subscribe/{tid}/issue → bid(빌키) 보관
 *   → 정기결제 POST /v1/subscribe/{bid}/payments, 카드 바꾸면 옛 빌키 POST /v1/subscribe/{bid}/expire
 * 카드 번호는 나이스 결제창에서만 입력하고 우리는 받지도 보관하지도 않는다.
 *
 * 환경변수: NICEPAY_CLIENT_KEY(클라이언트 키, Server 승인 모델) · NICEPAY_SECRET_KEY
 *   NICEPAY_API 기본 https://api.nicepay.co.kr (샌드박스 https://sandbox-api.nicepay.co.kr, 단 빌링 결제창은 샌드박스에 없다)
 * 키가 없고 AUTH_DEV=on 이면 결제를 흉내 낸다(화면 개발용). 운영에서 키가 없으면 결제를 막는다.
 */

export interface NicePayment {
  resultCode: string;
  resultMsg: string;
  tid: string;
  orderId: string;
  ediDate?: string;
  signature?: string;
  status: string; // paid · ready · failed · cancelled · partialCancelled · expired
  amount: number;
  receiptUrl?: string | null;
  card?: { cardCode?: string; cardName?: string; cardNum?: string | null } | null;
}

export interface NiceIssue {
  resultCode: string;
  resultMsg: string;
  tid: string;
  orderId: string;
  bid?: string;
  cardCode?: string;
  cardName?: string;
  status?: string;
}

/** 결제창 returnUrl 로 오는 값 (application/x-www-form-urlencoded) */
export interface NiceReturn {
  authResultCode?: string;
  authResultMsg?: string;
  tid?: string;
  clientId?: string;
  orderId?: string;
  amount?: string | number;
  mallReserved?: string;
  authToken?: string;
  signature?: string;
  isBill?: string;
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** ISO 8601 + KST (나이스 예시 형식 2026-11-21T10:00:00.000+09:00) */
export function ediDate(d = new Date()) {
  const k = new Date(d.getTime() + 9 * 3600_000).toISOString().replace('Z', '');
  return `${k}+09:00`;
}

/** 카드 번호 마스킹 "536112******1234" → "1234" */
export const last4Of = (cardNum?: string | null) => (cardNum ?? '').replace(/\D/g, '').slice(-4) || null;

@Injectable()
export class NiceClient {
  get clientId() {
    return env('NICEPAY_CLIENT_KEY') ?? null;
  }

  private get secret() {
    return env('NICEPAY_SECRET_KEY') ?? null;
  }

  get enabled() {
    return !!(this.clientId && this.secret);
  }

  get fake() {
    return !this.enabled && devAuth();
  }

  private get base() {
    return (env('NICEPAY_API') ?? 'https://api.nicepay.co.kr').replace(/\/$/, '');
  }

  private key() {
    const s = this.secret;
    if (!this.clientId || !s) throw new ServiceUnavailableException('결제 설정이 안 되어 있어요 (NICEPAY_CLIENT_KEY · NICEPAY_SECRET_KEY).');
    return s;
  }

  /**
   * 나이스 API 호출. 업무 결과는 HTTP 상태가 아니라 resultCode 로 본다(0000 성공).
   * 연결이 끊기거나 시간이 넘으면 'unknown' 오류를 던진다 (승인됐는지 모름 → 망취소 대상).
   */
  private async call<T extends { resultCode?: string; resultMsg?: string }>(path: string, body: unknown): Promise<T> {
    const auth = `Basic ${Buffer.from(`${this.clientId}:${this.key()}`).toString('base64')}`;
    let r: Response;
    try {
      r = await fetch(`${this.base}${path}`, {
        method: 'POST',
        headers: { authorization: auth, 'content-type': 'application/json;charset=utf-8' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new NiceUnknownError(`나이스페이 연결 실패: ${(e as Error).message}`);
    }
    const text = await r.text();
    let j: T | null = null;
    try {
      j = text ? (JSON.parse(text) as T) : null;
    } catch {
      j = null;
    }
    if (!j?.resultCode) {
      if (r.status >= 500) throw new NiceUnknownError(`나이스페이 ${r.status}: ${text.slice(0, 200)}`);
      throw new Error(`나이스페이 ${r.status}: ${text.slice(0, 200)}`);
    }
    // 9999: 일시적 오류 (같은 값으로 다시 부르라고 함) → 결과를 모르는 것으로
    if (j.resultCode === '9999') throw new NiceUnknownError(`나이스페이 ${j.resultCode}: ${j.resultMsg ?? ''}`);
    return j;
  }

  // ───────── 결제창 · 서명

  /** 결제창 returnUrl 위변조 검증: hex(sha256(authToken + clientId + amount + SecretKey)) */
  verifyReturn(p: NiceReturn) {
    if (this.fake) return true;
    if (!p.signature || !p.authToken || !p.clientId) return false;
    if (p.clientId !== this.clientId) return false;
    return same(sha256(`${p.authToken}${p.clientId}${p.amount ?? ''}${this.key()}`), p.signature.toLowerCase());
  }

  /** 결제 · 웹훅 응답 위변조 검증: hex(sha256(tid + amount + ediDate + SecretKey)) */
  verifyPayment(p: { tid?: string; amount?: number | string; ediDate?: string; signature?: string }) {
    if (this.fake) return true;
    if (!p.signature || !p.tid || !p.ediDate) return false;
    return same(sha256(`${p.tid}${p.amount ?? ''}${p.ediDate}${this.key()}`), p.signature.toLowerCase());
  }

  /**
   * 결제창 주문번호에 회원을 묶어 서명한다. returnUrl 은 나이스가 다른 사이트에서 POST 로 보내 로그인 쿠키가 안 오므로,
   * 누구의 카드인지는 이 주문번호로 안다. 형식: B{시각36}{회원 uuid 32자}{서명 10자} (64자 이하)
   */
  billOrderId(userId: string, now = Date.now()) {
    const u = userId.replace(/-/g, '');
    const body = `B${now.toString(36)}${u}`;
    return `${body}${this.mac(body)}`;
  }

  /** billOrderId 를 풀어 회원 id. 서명이 틀리거나 1시간이 지났으면 null */
  userOfBillOrder(orderId: string, now = Date.now()) {
    const m = /^B([0-9a-z]+)([0-9a-f]{32})([0-9a-f]{10})$/.exec(orderId ?? '');
    if (!m) return null;
    const body = `B${m[1]}${m[2]}`;
    if (!same(this.mac(body), m[3])) return null;
    const at = parseInt(m[1], 36);
    if (!(at > 0) || now - at > 3600_000) return null;
    const h = m[2];
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  private mac(s: string) {
    const k = this.secret ?? env('JWT_SECRET') ?? 'dev';
    return createHmac('sha256', k).update(s).digest('hex').slice(0, 10);
  }

  // ───────── API

  /** 빌키확정: 결제창 인증 tid → bid. amount 는 0 만 */
  async issue(tid: string): Promise<NiceIssue> {
    if (this.fake) return { resultCode: '0000', resultMsg: '테스트', tid, orderId: '', bid: `dev_bid_${tid}`, cardCode: '00', cardName: '테스트카드' };
    const edi = ediDate();
    return this.call<NiceIssue>(`/v1/subscribe/${encodeURIComponent(tid)}/issue`, {
      amount: 0,
      ediDate: edi,
      signData: sha256(`${tid}0${edi}${this.key()}`),
    });
  }

  /** 빌키 정기결제 (일시불) */
  async charge(d: { bid: string; orderId: string; amount: number; goodsName: string; buyerName?: string; buyerEmail?: string | null }): Promise<NicePayment> {
    if (this.fake)
      return {
        resultCode: '0000',
        resultMsg: '테스트',
        tid: `dev_${d.orderId}`,
        orderId: d.orderId,
        status: 'paid',
        amount: d.amount,
        card: { cardName: '테스트카드', cardNum: '123456******4242' },
      };
    const edi = ediDate();
    return this.call<NicePayment>(`/v1/subscribe/${encodeURIComponent(d.bid)}/payments`, {
      orderId: d.orderId,
      amount: d.amount,
      goodsName: d.goodsName.slice(0, 40),
      cardQuota: '0',
      useShopInterest: false,
      ...(d.buyerName ? { buyerName: d.buyerName.slice(0, 30) } : {}),
      ...(d.buyerEmail ? { buyerEmail: d.buyerEmail.slice(0, 60) } : {}),
      ediDate: edi,
      signData: sha256(`${d.orderId}${d.bid}${edi}${this.key()}`),
    });
  }

  /** 빌키 삭제 (카드 바꾸기 · 지우기 · 탈퇴). 지운 빌키는 되살릴 수 없다 */
  async expire(bid: string, orderId: string) {
    if (this.fake || bid.startsWith('dev_')) return { resultCode: '0000', resultMsg: '테스트' };
    const edi = ediDate();
    return this.call<{ resultCode: string; resultMsg: string }>(`/v1/subscribe/${encodeURIComponent(bid)}/expire`, {
      orderId,
      ediDate: edi,
      signData: sha256(`${orderId}${bid}${edi}${this.key()}`),
    });
  }

  /** 결제 취소 (전액 또는 cancelAmt 만큼) */
  async cancel(tid: string, orderId: string, reason: string, cancelAmt?: number): Promise<NicePayment> {
    if (this.fake) return { resultCode: '0000', resultMsg: '테스트', tid, orderId, status: 'cancelled', amount: cancelAmt ?? 0 };
    const edi = ediDate();
    return this.call<NicePayment>(`/v1/payments/${encodeURIComponent(tid)}/cancel`, {
      reason: reason.slice(0, 100),
      orderId,
      ...(cancelAmt ? { cancelAmt } : {}),
      ediDate: edi,
      signData: sha256(`${tid}${edi}${this.key()}`),
    });
  }

  /** 망취소: 승인됐는지 모를 때(연결 끊김 · 시간 초과) 주문번호로 되돌린다. 1시간 안에만 */
  async netCancel(orderId: string) {
    if (this.fake) return { resultCode: '0000', resultMsg: '테스트' };
    const edi = ediDate();
    return this.call<{ resultCode: string; resultMsg: string }>('/v1/payments/netcancel', {
      orderId,
      ediDate: edi,
      signData: sha256(`${orderId}${edi}${this.key()}`),
    });
  }
}

/** 나이스에 요청이 갔는지 · 승인됐는지 모르는 오류 (망취소 대상) */
export class NiceUnknownError extends Error {}
