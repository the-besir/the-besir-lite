/** 설정 > 약관 및 정책에서 바꾸는 동의 항목 */
export const CONSENTS = {
  terms: { title: '이용약관', required: true, href: '/terms' },
  privacy: { title: '개인정보 수집 및 이용 동의', required: true, href: '/privacy' },
  thirdParty: { title: '개인정보 제3자 제공 동의', required: true, href: '/third-party' },
  marketing: { title: '마케팅 정보 수신 동의', required: false, href: null },
} as const;

export type ConsentKind = keyof typeof CONSENTS;

/** 가입할 때 꼭 받아야 하는 동의 (카카오 · 네이버는 로그인 동의 화면에서, 애플 등은 가입 정보 화면에서) */
export const REQUIRED_CONSENTS = (Object.keys(CONSENTS) as ConsentKind[]).filter((k) => CONSENTS[k].required);

/**
 * 카카오 · 네이버 간편가입(로그인 동의 화면에서 약관 동의)에 등록한 약관 태그 → 동의 항목.
 * 카카오 디벨로퍼스 › 간편가입, 네이버 개발자센터 › 약관 동의에 같은 태그 · 같은 주소로 등록해 두었다 (2026-12-24).
 * 만 14세 이상 확인은 동의 항목이 아니라 기록만 남긴다 (카카오 user_age_check, 네이버는 태그 없음).
 */
export const SIGNUP_TERM_TAGS: Record<string, ConsentKind> = {
  service_terms: 'terms',
  privacy: 'privacy',
  third_party: 'thirdParty',
};

export interface ConsentState {
  kind: ConsentKind;
  /** null = 아직 고르지 않음 */
  agreed: boolean | null;
  /** 마지막으로 바꾼 때 */
  at: string | null;
}

/** 동의 문서 시행일. 문서를 바꾸면 app/src/lib/legal.ts 의 LEGAL_VERSION 과 같이 올린다 */
export const CONSENT_VERSION = '2026-12-21';
