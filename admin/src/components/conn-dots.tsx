'use client';

import type { ChannelKey, ConnectionStatus } from '@lite/shared';
import { ChannelIcon, cn } from '@lite/ui';

/** 채널 아이콘 줄. 연결 문제면 빨간(로그인) · 노란(인증) 점 */
export function ConnDots({ c }: { c: Partial<Record<ChannelKey, ConnectionStatus>> }) {
  const list = (Object.entries(c) as [ChannelKey, ConnectionStatus][]).filter(([, s]) => s !== 'none');
  if (!list.length) return <span className="text-xs text-ink-3">연결 없음</span>;
  return (
    <span className="flex items-center gap-1.5">
      {list.map(([ch, s]) => (
        <span key={ch} className="relative" title={`${ch} · ${s}`}>
          <ChannelIcon channel={ch} size={20} />
          {s !== 'connected' && <span className={cn('absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-card', s === 'challenge' ? 'bg-warn' : 'bg-bad')} />}
        </span>
      ))}
    </span>
  );
}
