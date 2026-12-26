'use client';

/** 설정 > 약관 및 정책: 동의 스위치. 필수 동의는 켜진 채 잠그고, 선택 동의만 켜고 끈다 */
import { CONSENTS, type ConsentKind, type ConsentState } from '@lite/shared';
import { Switch, useToast } from '@lite/ui';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useQuery } from '@/lib/query';

export function ConsentRows() {
  const toast = useToast();
  const q = useQuery('consents', () => api.consents());
  const [busy, setBusy] = useState<ConsentKind | null>(null);
  const [local, setLocal] = useState<Partial<Record<ConsentKind, ConsentState>>>({});

  const set = async (kind: ConsentKind, agreed: boolean) => {
    setBusy(kind);
    try {
      const r = await api.setConsent(kind, agreed);
      setLocal((m) => ({ ...m, [kind]: r }));
      toast(`${CONSENTS[kind].title.replace(/ 동의$/, '')}에 ${agreed ? '동의했어요' : '동의를 철회했어요'}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : '저장하지 못했어요', { tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {(Object.keys(CONSENTS) as ConsentKind[]).map((kind) => {
        const c = CONSENTS[kind];
        const s = local[kind] ?? q.data?.find((x) => x.kind === kind);
        const on = c.required || s?.agreed === true;
        return (
          <div key={kind} className="flex items-center justify-between gap-4 py-4">
            {c.href ? (
              <Link href={c.href} className="min-w-0 flex-1 text-base font-medium underline-offset-4 hover:underline">
                {c.title}
              </Link>
            ) : (
              <span className="min-w-0 flex-1 text-base font-medium">{c.title}</span>
            )}
            <Switch checked={on} label={c.title} disabled={c.required || busy === kind || !q.data} onChange={(v) => set(kind, v)} />
          </div>
        );
      })}
    </>
  );
}
