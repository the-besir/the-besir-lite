'use client';

import { Button, Card, Input } from '@lite/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Logo } from '@/components/logo';
import { isDemo } from '@/lib/api';

const ERR: Record<string, string> = {
  role: '운영자로 등록되지 않은 계정이에요. 관리자에게 등록을 요청해 주세요.',
  state: '로그인 확인에 실패했어요. 다시 시도해 주세요.',
  cancel: '로그인을 취소했어요.',
  setup: '구글 로그인이 아직 설정되지 않았어요 (NEXT_PUBLIC_GOOGLE_CLIENT_ID).',
  server: '로그인하지 못했어요. 잠시 후 다시 시도해 주세요.',
  dev: '개발용 로그인이 꺼져 있어요 (server AUTH_DEV=on).',
};

// 개발용 이메일 로그인은 로컬에서만 (운영 배포에는 구글 로그인만)
const DEV = process.env.NODE_ENV !== 'production';

export default function LoginPage() {
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-5" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

function Login() {
  const err = useSearchParams().get('error');
  const router = useRouter();
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas px-4">
      <Card className="w-full max-w-sm p-7">
        <Logo />
        <h1 className="mt-6 text-xl font-bold">운영자 로그인</h1>
        <p className="mt-1 text-sm text-ink-3">등록된 운영자 구글 계정으로 들어와요. 여러 기기에서 동시에 써도 돼요.</p>
        {err && <p className="mt-4 rounded-xl bg-bad-soft px-3 py-2 text-sm text-bad">{ERR[err] ?? '로그인하지 못했어요.'}</p>}
        {isDemo ? (
          <Button block size="lg" className="mt-6" onClick={() => router.push('/')}>
            데모로 들어가기
          </Button>
        ) : (
          <>
            <a
              href="/auth/google"
              className="mt-6 flex h-12 w-full items-center justify-center gap-2.5 rounded-xl border border-line-strong bg-card text-[15px] font-semibold text-ink transition hover:bg-hover"
            >
              <GoogleMark /> Google 계정으로 로그인
            </a>
            {DEV && (
              <details className="mt-5 text-sm">
                <summary className="cursor-pointer text-ink-3">개발용 로그인</summary>
                <form action="/auth/dev" method="post" className="mt-3 flex flex-col gap-2">
                  <Input name="email" type="email" required placeholder="운영자 이메일" />
                  <Button block type="submit" variant="secondary">
                    들어가기
                  </Button>
                </form>
              </details>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
