/** 서버가 뜨기 전에 꼭 있어야 하는 환경변수. 빠졌으면 바로 멈춰 배포 화면에서 알아차리게 한다. */
const REQUIRED = ['DATABASE_URL', 'JWT_SECRET', 'DATA_ENCRYPTION_KEY'] as const;

export function assertEnv() {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(`환경변수가 없다: ${missing.join(', ')}`);
  }
  if (Buffer.from(process.env.DATA_ENCRYPTION_KEY!, 'base64').length !== 32) {
    throw new Error('DATA_ENCRYPTION_KEY 는 32바이트 base64 여야 한다.');
  }
}

/** 빈 문자열은 없는 것으로 */
export const env = (k: string): string | null => {
  const v = process.env[k]?.trim();
  return v ? v : null;
};

export const devAuth = () => env('AUTH_DEV') === 'on';

/** 지금 켤 채널 단계 (1: 네이버 · 인스타 · 스레드, 2: 배달앱, 3: 매출) */
export const litePhase = (): 1 | 2 | 3 => {
  const n = Number(env('LITE_PHASE') ?? 1);
  return n >= 3 ? 3 : n >= 2 ? 2 : 1;
};

/** 이 서버의 바깥 주소 (OAuth 돌아올 곳 · 로컬 파일 주소) */
export const apiUrl = () =>
  (env('API_URL') ?? `http://localhost:${env('PORT') ?? 16080}`).replace(
    /\/+$/,
    '',
  );

export const appUrl = () =>
  (env('APP_URL') ?? 'http://localhost:16000').replace(/\/+$/, '');
