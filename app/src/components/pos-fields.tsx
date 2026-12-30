'use client';

/**
 * POS 연결 입력칸: 접속 사이트 주소만 받는다.
 * 서버가 주소로 연동된 POS 를 찾고, 처음 보는 주소면 운영자 콘솔 'POS 신청'으로 보내
 * 맥미니가 연동을 만든 뒤 자동으로 로그인해 매출을 가져온다.
 */
import { Field, Input } from '@lite/ui';

export interface PosValue {
  siteUrl: string;
}

export const emptyPos = (): PosValue => ({ siteUrl: '' });

/** 연결하기를 눌러도 되는지 */
export const posReady = (v: PosValue) => v.siteUrl.trim().length >= 4;

export function PosFields({ value, onChange }: { value: PosValue; onChange: (v: PosValue) => void }) {
  return (
    <Field label="접속 사이트 주소" hint="PC 에서 매출을 볼 때 로그인하는 POS 관리자 사이트 주소예요. 처음 보는 POS 면 더비서가 연동을 준비한 뒤 자동으로 연결해요.">
      <Input
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        value={value.siteUrl}
        onChange={(e) => onChange({ siteUrl: e.target.value })}
        placeholder="https://"
      />
    </Field>
  );
}
