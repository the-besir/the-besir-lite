/** 요금제 그림 (상품 사진 자리) */
import type { PlanKey } from '@lite/shared';
import { cn } from '@lite/ui';
import { Crown, Rocket, Sprout, Store } from 'lucide-react';

const ART: Record<PlanKey, { Icon: typeof Sprout; bg: string; fg: string }> = {
  free: { Icon: Sprout, bg: 'from-[#e8f7ee] to-[#cdeedb]', fg: 'text-[#1f9d55]' },
  basic: { Icon: Store, bg: 'from-[#eef0ff] to-[#d9dcff]', fg: 'text-[#5b55e8]' },
  pro: { Icon: Rocket, bg: 'from-[#f1e9ff] to-[#dccbff]', fg: 'text-[#7c3aed]' },
  plus: { Icon: Crown, bg: 'from-[#fff4e0] to-[#ffe2ad]', fg: 'text-[#d97706]' },
};

export function PlanArt({ plan, className }: { plan: PlanKey; className?: string }) {
  const a = ART[plan];
  return (
    <div className={cn('flex items-center justify-center rounded-2xl bg-gradient-to-br', a.bg, className)} aria-hidden>
      <a.Icon className={cn('size-[42%]', a.fg)} strokeWidth={1.8} />
    </div>
  );
}
