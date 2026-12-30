import { parseSales } from './parse';
import { afterChunk, initialState, liveDue, nextChunk, readState } from './plan';

describe('배달앱 매출 읽기', () => {
  it('주문: 한국 날짜로 묶고, 못 읽은 금액은 null, 주문번호 겹치면 하나', () => {
    const r = parseSales({
      from: '2026-11-01',
      to: '2026-11-30',
      orders: [
        {
          externalId: 'T0TEST000001',
          shopId: '1000001',
          orderedAt: '2026-11-30T23:29:02+09:00',
          status: 'done',
          service: 'delivery',
          payMethod: '바로결제',
          menuAmount: 32000,
          discount: 1000,
          deliveryTip: null,
          payAmount: 31000,
          fee: 4023,
          deliveryCost: 3400,
          settleAmount: 23577,
          settleDate: '2026-12-03',
          items: [{ name: '쭈꾸미철판', qty: 1, amount: 32000, options: ['보통맛'] }],
          detail: { ad: 'BAEMIN_1_PLUS' },
        },
        { externalId: 'T0TEST000001', orderedAt: '2026-11-30T20:00:00+09:00', payAmount: 1 },
        { externalId: 'x', orderedAt: 'nope', payAmount: 1 },
        { externalId: 77, orderedAt: '2026-11-02T01:00:00+09:00', payAmount: '15000', status: 'weird', fee: 'abc' },
      ],
    });
    expect(r.from).toBe('2026-11-01');
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({
      externalId: 'T0TEST000001',
      date: '2026-11-30',
      fee: 4023,
      settleDate: '2026-12-03',
      deliveryTip: null,
    });
    expect(r.rows[1]).toMatchObject({
      externalId: '77',
      date: '2026-11-02',
      payAmount: 15000,
      status: 'progress',
      service: 'other',
      fee: null,
    });
  });
  it('모양이 틀리면 빈 목록', () => {
    expect(parseSales(null).rows).toEqual([]);
    expect(parseSales({ orders: 'x' }).rows).toEqual([]);
  });
});

describe('3년치 채우기 계획', () => {
  it('그저께부터 거꾸로, 채널마다 크기대로, 바닥에서 끝', () => {
    const s = initialState('2026-12-24');
    expect(s.backTo).toBe('2026-12-22');
    expect(s.floor).toBe('2023-12-24');
    expect(nextChunk(s, 'bm')).toEqual({ from: '2026-11-22', to: '2026-12-22' });
    const s2 = afterChunk(s, { from: '2026-11-22' }, false, new Date());
    expect(s2.backTo).toBe('2026-11-21');
    expect(s2.doneAt).toBeNull();
    // 배달특급은 1년씩 → 그저께부터 바닥까지 1,095일이라 세 번
    let b = initialState('2026-12-24');
    let n = 0;
    for (let c = nextChunk(b, 'bdtg'); c; c = nextChunk(b, 'bdtg')) {
      b = afterChunk(b, c, false, new Date());
      n++;
    }
    expect(n).toBe(3);
    expect(b.doneAt).toBeTruthy();
  });
  it('사이트 한도(요기요 2년)에 걸리면 끝', () => {
    const s = afterChunk(initialState('2026-12-24'), { from: '2024-10-01' }, true, new Date());
    expect(s.doneAt).toBeTruthy();
    expect(nextChunk(s, 'ygy')).toBeNull();
  });
  it('저장된 상태가 없거나 틀리면 처음부터', () => {
    expect(readState(null, '2026-12-24').backTo).toBe('2026-12-22');
    expect(readState({ backTo: '2025-01-01', floor: '2023-12-24' }, '2026-12-24').backTo).toBe('2025-01-01');
  });
});

describe('로그인 멈춤 감시', () => {
  const { loginStuckReason } =
    jest.requireActual<typeof import('../routines/lite-routines')>('../routines/lite-routines');
  const t0 = new Date('2026-12-24T10:00:00Z');
  const at = (min: number) => t0.getTime() + min * 60_000;
  it('맥미니가 4분 안에 안 가져가면 실패, 그 전엔 기다림', () => {
    const j = { state: 'queued' as const, createdAt: t0, startedAt: null, error: null };
    expect(loginStuckReason(j, t0, at(3))).toBeNull();
    expect(loginStuckReason(j, t0, at(5))).toMatch(/맥미니가 로그인을 시작하지 못했어요/);
  });
  it('9분 넘게 로그인 중이면 실패, 작업이 실패했으면 그 이유를 바로', () => {
    expect(loginStuckReason({ state: 'leased', createdAt: t0, startedAt: t0, error: null }, t0, at(8))).toBeNull();
    expect(loginStuckReason({ state: 'leased', createdAt: t0, startedAt: t0, error: null }, t0, at(10))).toMatch(/9분/);
    expect(loginStuckReason({ state: 'failed', createdAt: t0, startedAt: t0, error: '리스 만료' }, t0, at(1))).toMatch(
      /리스 만료/,
    );
  });
});

describe('실시간 매출 주기', () => {
  const at = (kst: string) => new Date(`2026-12-30T${kst}:00+09:00`);
  it('배민 · 요기요 등은 10분마다, 쿠팡이츠는 정시에만 (1시간에 한 번)', () => {
    expect(liveDue('bm', at('10:10'))).toBe(true);
    expect(liveDue('cpe', at('10:00'))).toBe(true);
    expect(liveDue('cpe', at('10:03'))).toBe(true);
    for (const t of ['10:10', '10:20', '10:30', '10:40', '10:50']) expect(liveDue('cpe', at(t))).toBe(false);
    expect(liveDue('cpe', at('11:00'))).toBe(true);
    // 하루 24번
    let n = 0;
    for (let m = 0; m < 1440; m += 10) if (liveDue('cpe', new Date(Date.parse('2026-12-30T00:00:00+09:00') + m * 60_000))) n++;
    expect(n).toBe(24);
  });
});
