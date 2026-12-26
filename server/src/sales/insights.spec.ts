import { buildInsights, won, type DailyIn, type OrderIn } from './insights';

const T = '2026-12-26'; // 토요일
const at = (ymd: string, hm: string) => Date.parse(`${ymd}T${hm}:00+09:00`);
const order = (o: Partial<OrderIn> & { date: string }): OrderIn => ({
  channel: 'bm',
  orderedAt: at(o.date, '18:30'),
  status: 'done',
  service: 'delivery',
  payAmount: 30000,
  fee: 3000,
  deliveryCost: 3000,
  settleAmount: 24000,
  items: [{ name: '쭈꾸미철판', qty: 1, amount: 30000 }],
  ...o,
});

describe('매출 인사이트', () => {
  it('금액 문장', () => {
    expect(won(9500)).toBe('9,500원');
    expect(won(6_301_400)).toBe('630만원');
    expect(won(123_456)).toBe('12.3만원');
  });

  it('오늘 · 지난주 같은 시각 · 이번 달 · 요일 · 시간대 · 수수료 · 취소', () => {
    const daily: DailyIn[] = [];
    // 11월 · 12월: 매일 10만원, 금요일만 20만원
    for (let d = new Date('2026-10-20T00:00:00Z'); d.toISOString().slice(0, 10) <= T; d.setUTCDate(d.getUTCDate() + 1)) {
      const ymd = d.toISOString().slice(0, 10);
      const amount = d.getUTCDay() === 5 ? 200_000 : ymd >= '2026-12-01' ? 120_000 : 100_000;
      daily.push({ date: ymd, channel: 'bm', orders: 4, amount });
    }
    const orders: OrderIn[] = [
      order({ date: T, orderedAt: at(T, '12:00') }),
      order({ date: T, orderedAt: at(T, '12:30') }),
      // 지난주 같은 요일: 지금(13:00) 전 1건, 뒤 1건 (뒤 것은 비교에서 뺀다)
      order({ date: '2026-12-19', orderedAt: at('2026-12-19', '11:00') }),
      order({ date: '2026-12-19', orderedAt: at('2026-12-19', '19:00') }),
      order({ date: '2026-12-20', status: 'cancelled' }),
      ...Array.from({ length: 30 }, (_, i) => order({ date: '2026-12-10', orderedAt: at('2026-12-10', i % 3 ? '18:10' : '19:20') })),
    ];
    const s = buildInsights({ today: T, now: at(T, '13:00'), daily, orders, upcoming: [{ date: '2026-12-28', amount: 500_000 }], sync: [] });
    expect(s.today).toMatchObject({ amount: 60000, orders: 2, lastWeek: { amount: 30000, orders: 1 } });
    expect(s.month.from).toBe('2026-12-01');
    expect(s.month.prev.amount).toBeGreaterThan(0);
    expect(s.weekdays[5].avg).toBe(200_000);
    expect(s.hours[18].orders).toBe(20);
    expect(s.channels[0]).toMatchObject({ channel: 'bm', feeRate: 0.2 });
    expect(s.cancel.count).toBe(1);
    expect(s.menus[0].name).toBe('쭈꾸미철판');
    expect(s.days).toHaveLength(30);
    expect(s.settle.next).toEqual({ date: '2026-12-28', amount: 500_000 });
    const kinds = s.insights.map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(['month', 'settle', 'weekday', 'hour', 'fee', 'menu']));
    expect(s.insights.find((i) => i.kind === 'weekday')?.text).toContain('금요일');
    expect(s.insights.find((i) => i.kind === 'hour')?.text).toContain('18시 ~ 20시');
  });

  it('데이터가 없으면 인사이트도 없다', () => {
    const s = buildInsights({ today: T, now: at(T, '13:00'), daily: [], orders: [], upcoming: [], sync: [] });
    expect(s.hasData).toBe(false);
    expect(s.insights).toEqual([]);
  });
});
