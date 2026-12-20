'use client';

import { Button, Card, Input } from '@lite/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Logo } from '@/components/logo';
import { isDemo } from '@/lib/api';

const ERR: Record<string, string> = {
  role: '운영자 계정이 아니에요.',
  server: '로그인하지 못했어요.',
  dev: '개발용 로그인이 꺼져 있어요 (server AUTH_DEV=on).',
};

export default function LoginPage() {
  return (
    <Suspense>
      <Login />
    </Suspense>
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
        <p className="mt-1 text-sm text-ink-3">허용된 운영자 계정만 들어올 수 있어요.</p>
        {err && <p className="mt-4 rounded-xl bg-bad-soft px-3 py-2 text-sm text-bad">{ERR[err] ?? '로그인하지 못했어요.'}</p>}
        {isDemo ? (
          <Button block size="lg" className="mt-6" onClick={() => router.push('/')}>
            데모로 들어가기
          </Button>
        ) : (
          <form action="/auth/dev" method="post" className="mt-6 flex flex-col gap-2">
            <Input name="email" type="email" required placeholder="운영자 이메일" />
            <Button block size="lg" type="submit">
              들어가기
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
