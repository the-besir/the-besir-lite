'use client';

/**
 * POS 연결 입력칸: POS 고르기 · (목록에 없으면) POS 이름 · 접속 사이트 주소.
 * 목록은 더비서에 연동 코드가 있는 POS. 목록에 없는 POS 는 주소를 받아 운영자 콘솔 'POS 신청'으로 가고,
 * 맥미니가 연동을 만들면 자동으로 로그인해 매출을 가져온다.
 */
import type { PosVendorOption } from '@lite/shared';
import { Field, Input, Select, cn } from '@lite/ui';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export const OTHER = '__other';

export interface PosValue {
  /** 고른 POS key, 목록에 없으면 OTHER, 아직 안 골랐으면 '' */
  vendor: string;
  vendorName: string;
  siteUrl: string;
}

export const emptyPos = (): PosValue => ({ vendor: '', vendorName: '', siteUrl: '' });

/** 연결하기를 눌러도 되는지 */
export const posReady = (v: PosValue) => !!v.vendor && v.siteUrl.trim().length >= 4 && (v.vendor !== OTHER || !!v.vendorName.trim());

export function PosFields({ value, onChange }: { value: PosValue; onChange: (v: PosValue) => void }) {
  const [list, setList] = useState<PosVendorOption[] | null>(null);
  useEffect(() => {
    api.posVendors().then(setList, () => setList([]));
  }, []);
  // 연동된 POS 가 하나도 없으면 바로 '직접 입력'
  useEffect(() => {
    if (list && !list.length && !value.vendor) onChange({ ...value, vendor: OTHER });
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (key: string) => {
    const v = list?.find((x) => x.key === key);
    onChange({ ...value, vendor: key, siteUrl: v?.loginUrl ?? (key === OTHER ? '' : value.siteUrl) });
  };

  return (
    <>
      <Field label="사용하는 POS">
        <Select
          value={value.vendor}
          onChange={(e) => pick(e.target.value)}
          className={cn(!value.vendor && 'text-ink-3')}
        >
          <option value="" disabled>
            {list ? 'POS 를 골라 주세요' : '불러오는 중…'}
          </option>
          {list?.map((v) => (
            <option key={v.key} value={v.key}>
              {v.name}
            </option>
          ))}
          <option value={OTHER}>목록에 없어요 (직접 입력)</option>
        </Select>
      </Field>
      {value.vendor === OTHER && (
        <Field label="POS 이름">
          <Input value={value.vendorName} onChange={(e) => onChange({ ...value, vendorName: e.target.value })} placeholder="예: 포스뱅크, 유니온포스" maxLength={60} />
        </Field>
      )}
      <Field
        label="접속 사이트 주소"
        hint={value.vendor === OTHER ? 'PC 에서 매출을 볼 때 로그인하는 POS 관리자 사이트 주소예요. 처음 보는 POS 면 더비서가 연동을 준비한 뒤 자동으로 연결해요.' : undefined}
      >
        <Input
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          value={value.siteUrl}
          onChange={(e) => onChange({ ...value, siteUrl: e.target.value })}
          placeholder="https://"
        />
      </Field>
    </>
  );
}
