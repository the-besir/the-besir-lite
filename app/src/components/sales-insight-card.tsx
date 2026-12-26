'use client';

/** 대시보드 '매출 인사이트': 배달앱 주문으로 계산한 한 줄들 (GET /stores/:id/sales/insights). 연결이나 할 말이 없으면 안 보인다 */
import type { SalesInsight } from '@lite/shared';
import { CalendarRange, Card, CardHeader, ChartIcon, Clock, Coins, IconTile, Receipt, Wallet, XCircle, type LiteIcon } from '@lite/ui';
import { MoreLink } from '@/components/more-link';
import { api } from '@/lib/api';
import { useQuery } from '@/lib/query';

const ICON: Record<SalesInsight['kind'], LiteIcon> = {
  today: Clock,
  month: ChartIcon,
  settle: Wallet,
  weekday: CalendarRange,
  hour: Clock,
  fee: Coins,
  menu: Receipt,
  avg: Receipt,
  cancel: XCircle,
};

export function SalesInsightCard({ storeId }: { storeId: string }) {
  const q = useQuery(`sales-insights:${storeId}`, () => api.salesInsights(storeId), { refreshMs: 5 * 60_000 });
  const s = q.data;
  if (!s || !s.sync.length || !s.insights.length) return null;
  return (
    <Card>
      <CardHeader title="매출 인사이트" sub="배달앱 주문으로 계산했어요" action={<MoreLink href="/sales">매출 보기</MoreLink>} />
      <ul className="flex flex-col gap-4">
        {s.insights.slice(0, 6).map((it) => {
          const I = ICON[it.kind];
          return (
            <li key={it.kind} className="flex items-start gap-3">
              <IconTile tone={it.tone === 'good' ? 'ok' : it.tone === 'bad' ? 'bad' : 'brand'}>
                <I className="size-5" />
              </IconTile>
              <p className="min-w-0 flex-1 pt-2 text-sm text-ink">{it.text}</p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
