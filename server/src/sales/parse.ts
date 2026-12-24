/**
 * 맥미니가 돌려준 배달앱 매출 읽기 (순수 함수). 규격은 the-besir-collector src/tasks/delivery.ts SaleOrder.
 * { from, to, shops, orders: [{ externalId, shopId, orderedAt, status, service, payMethod, menuAmount, discount,
 *   deliveryTip, payAmount, fee, deliveryCost, settleAmount, settleDate, items, detail }], beforeLimit? }
 * 못 읽은 금액은 null 로 둔다(0 으로 바꾸지 않음).
 */
export interface SaleRow {
  externalId: string;
  shopId: string | null;
  orderedAt: Date;
  /** 한국 날짜 YYYY-MM-DD */
  date: string;
  status: 'done' | 'cancelled' | 'progress';
  service: 'delivery' | 'takeout' | 'eatin' | 'other';
  payMethod: string | null;
  menuAmount: number | null;
  discount: number | null;
  deliveryTip: number | null;
  payAmount: number;
  fee: number | null;
  deliveryCost: number | null;
  settleAmount: number | null;
  settleDate: string | null;
  items: { name: string; qty: number; amount: number | null; options: string[] }[];
  detail: Record<string, unknown>;
}

const STATUS = ['done', 'cancelled', 'progress'] as const;
const SERVICE = ['delivery', 'takeout', 'eatin', 'other'] as const;
const KST = 9 * 3600_000;

const str = (v: unknown, n = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
const int = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && Math.abs(n) < 2_000_000_000 ? Math.round(n) : null;
};
const ymd = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export function parseSales(result: unknown): {
  rows: SaleRow[];
  from: string | null;
  to: string | null;
  beforeLimit: boolean;
} {
  const r = (result ?? {}) as { orders?: unknown; from?: unknown; to?: unknown; beforeLimit?: unknown };
  const L = Array.isArray(r.orders) ? r.orders : [];
  const seen = new Set<string>();
  const rows: SaleRow[] = [];
  for (const raw of L) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const externalId = str(o.externalId, 100) ?? (typeof o.externalId === 'number' ? String(o.externalId) : null);
    const at = typeof o.orderedAt === 'string' ? new Date(o.orderedAt) : null;
    const pay = int(o.payAmount);
    if (!externalId || !at || !Number.isFinite(at.getTime()) || pay == null || seen.has(externalId)) continue;
    seen.add(externalId);
    const items = (Array.isArray(o.items) ? o.items : []).slice(0, 100).map((x) => {
      const i = (x ?? {}) as Record<string, unknown>;
      return {
        name: str(i.name, 200) ?? '',
        qty: int(i.qty) ?? 1,
        amount: int(i.amount),
        options: (Array.isArray(i.options) ? i.options : [])
          .map((z) => str(z, 100))
          .filter((z): z is string => !!z)
          .slice(0, 30),
      };
    });
    rows.push({
      externalId,
      shopId: str(o.shopId, 60),
      orderedAt: at,
      date: new Date(at.getTime() + KST).toISOString().slice(0, 10),
      status: (STATUS as readonly string[]).includes(o.status as string) ? (o.status as SaleRow['status']) : 'progress',
      service: (SERVICE as readonly string[]).includes(o.service as string)
        ? (o.service as SaleRow['service'])
        : 'other',
      payMethod: str(o.payMethod, 60),
      menuAmount: int(o.menuAmount),
      discount: int(o.discount),
      deliveryTip: int(o.deliveryTip),
      payAmount: pay,
      fee: int(o.fee),
      deliveryCost: int(o.deliveryCost),
      settleAmount: int(o.settleAmount),
      settleDate: ymd(o.settleDate),
      items: items.filter((i) => i.name),
      detail:
        o.detail && typeof o.detail === 'object' && !Array.isArray(o.detail)
          ? (o.detail as Record<string, unknown>)
          : {},
    });
  }
  return { rows, from: ymd(r.from), to: ymd(r.to), beforeLimit: r.beforeLimit === true };
}
