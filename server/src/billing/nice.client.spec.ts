import { createHash } from 'node:crypto';
import { ediDate, last4Of, NiceClient } from './nice.client';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('NiceClient', () => {
  const OLD = { ...process.env };
  beforeEach(() => {
    process.env.NICEPAY_CLIENT_KEY = 'R2_client';
    process.env.NICEPAY_SECRET_KEY = 'secret123';
    delete process.env.AUTH_DEV;
  });
  afterAll(() => {
    process.env = OLD;
  });

  it('ediDate 는 KST ISO 8601', () => {
    expect(ediDate(new Date('2026-12-23T01:02:03.004Z'))).toBe('2026-12-23T10:02:03.004+09:00');
  });

  it('카드 번호 끝 4자리', () => {
    expect(last4Of('536112******1234')).toBe('1234');
    expect(last4Of(null)).toBeNull();
  });

  it('주문번호에 회원을 묶고 다시 푼다 (64자 이하, 서명 · 1시간)', () => {
    const c = new NiceClient();
    const uid = '0193f0a2-1b2c-7d3e-8f40-123456789abc';
    const now = Date.now();
    const oid = c.billOrderId(uid, now);
    expect(oid.length).toBeLessThanOrEqual(64);
    expect(c.userOfBillOrder(oid, now + 1000)).toBe(uid);
    expect(c.userOfBillOrder(oid, now + 3600_001)).toBeNull();
    const tampered = oid.slice(0, 20) + (oid[20] === 'a' ? 'b' : 'a') + oid.slice(21);
    expect(c.userOfBillOrder(tampered, now)).toBeNull();
    expect(c.userOfBillOrder('lite_1_abc', now)).toBeNull();
  });

  it('결제창 서명: sha256(authToken + clientId + amount + secret)', () => {
    const c = new NiceClient();
    const p = { authToken: 'tok', clientId: 'R2_client', amount: '0', signature: sha('tokR2_client0secret123') };
    expect(c.verifyReturn(p)).toBe(true);
    expect(c.verifyReturn({ ...p, amount: '100' })).toBe(false);
    expect(c.verifyReturn({ ...p, clientId: 'other' })).toBe(false);
  });

  it('결제 · 웹훅 서명: sha256(tid + amount + ediDate + secret)', () => {
    const c = new NiceClient();
    const p = { tid: 't1', amount: 69000, ediDate: '2026-12-23T10:00:00.000+0900', signature: sha('t1690002026-12-23T10:00:00.000+0900secret123') };
    expect(c.verifyPayment(p)).toBe(true);
    expect(c.verifyPayment({ ...p, amount: 1 })).toBe(false);
  });

  it('빌키 결제 요청: signData = sha256(orderId + bid + ediDate + secret)', async () => {
    const c = new NiceClient();
    const calls: { url: string; body: any; auth: string }[] = [];
    const f = jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init!.body)), auth: (init!.headers as any).authorization });
      return new Response(JSON.stringify({ resultCode: '0000', resultMsg: 'ok', tid: 'T', orderId: 'o1', status: 'paid', amount: 69000 }));
    });
    const r = await c.charge({ bid: 'BID', orderId: 'o1', amount: 69000, goodsName: '프로 플러스' });
    f.mockRestore();
    expect(r.status).toBe('paid');
    expect(calls[0].url).toBe('https://api.nicepay.co.kr/v1/subscribe/BID/payments');
    expect(calls[0].auth).toBe(`Basic ${Buffer.from('R2_client:secret123').toString('base64')}`);
    const b = calls[0].body;
    expect(b).toMatchObject({ orderId: 'o1', amount: 69000, cardQuota: '0', useShopInterest: false });
    expect(b.signData).toBe(sha(`o1BID${b.ediDate}secret123`));
  });

  it('9999 · 연결 실패는 결과를 모르는 오류로', async () => {
    const c = new NiceClient();
    const f = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ resultCode: '9999', resultMsg: '일시 오류' })));
    await expect(c.charge({ bid: 'B', orderId: 'o', amount: 1, goodsName: 'g' })).rejects.toThrow('9999');
    f.mockRestore();
  });
});
