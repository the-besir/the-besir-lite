'use client';

/**
 * 가입 정보: 이름 · 성별 · 연령대 · 연락처 (모두 필수).
 * 카카오에서 받은 값은 미리 채워 두고, 빠진 것만 사장님이 채운다. 다 채우면 네이버 연결(매장)로.
 * 필수 약관 동의 기록이 없으면(애플 로그인 등. 카카오는 로그인 동의 화면에서 받는다) 약관 동의도 여기서 받는다.
 */
import { CONSENTS, AGE_LABEL, AGE_RANGES, GENDER_LABEL, type AgeRange, type Gender } from '@lite/shared';
import { Button, Field, Input, Segmented, Spinner, useToast } from '@lite/ui';
import { Check, ChevronRight, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Logo } from '@/components/logo';
import { api } from '@/lib/api';
import { invalidate, setCache, useQuery } from '@/lib/query';

/** 가입 정보 화면의 약관 동의 줄 (만 14세 이상 · 필수 약관 · 마케팅 선택) */
const TERM_ROWS: { key: string; title: string; required: boolean; href: string | null }[] = [
  { key: 'age14', title: '만 14세 이상이에요', required: true, href: null },
  { key: 'terms', title: CONSENTS.terms.title, required: true, href: CONSENTS.terms.href },
  { key: 'privacy', title: CONSENTS.privacy.title, required: true, href: CONSENTS.privacy.href },
  { key: 'thirdParty', title: CONSENTS.thirdParty.title, required: true, href: CONSENTS.thirdParty.href },
  { key: 'marketing', title: CONSENTS.marketing.title, required: false, href: null },
];

function CheckBox({ on }: { on: boolean }) {
  return (
    <span className={on ? 'flex size-[22px] shrink-0 items-center justify-center rounded-md bg-brand text-white' : 'flex size-[22px] shrink-0 items-center justify-center rounded-md border border-line bg-card text-transparent'}>
      <Check className="size-4" strokeWidth={3} />
    </span>
  );
}

/** 010-1234-5678 모양으로 (입력하면서) */
function formatPhone(v: string) {
  const d = v.replace(/\D/g, '').slice(0, 11);
  if (d.length < 4) return d;
  if (d.length < 8) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, d.length - 4)}-${d.slice(-4)}`;
}

export default function SignupPage() {
  const me = useQuery('me', () => api.me());
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState('');
  const [gender, setGender] = useState<Gender | ''>('');
  const [age, setAge] = useState<AgeRange | ''>('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState<Record<string, boolean>>({});

  // 이미 다 채운 사장님이 예전 주소(/signup)로 다시 들어오면(앱이 마지막 화면을 되살리거나 뒤로 가기) 바로 홈으로
  useEffect(() => {
    const m = me.data;
    if (m && m.profileComplete && m.termsAgreed && !busy) router.replace('/');
  }, [me.data, busy, router]);

  useEffect(() => {
    const m = me.data;
    if (!m) return;
    setName(m.name === '사장님' ? '' : m.name);
    setGender(m.gender ?? '');
    setAge(m.ageRange ?? '');
    setPhone(m.phone ? formatPhone(m.phone) : '');
  }, [me.data]);

  const phoneOk = /^01\d-\d{3,4}-\d{4}$/.test(phone);
  const needTerms = me.data ? !me.data.termsAgreed : false;
  const termsOk = !needTerms || TERM_ROWS.every((r) => !r.required || agree[r.key]);
  const allOn = TERM_ROWS.every((r) => agree[r.key]);
  const ok = name.trim() && gender && age && phoneOk && termsOk;

  async function save() {
    if (!ok) return;
    setBusy(true);
    try {
      const me = await api.saveProfile({
        name: name.trim(),
        gender: gender as Gender,
        ageRange: age as AgeRange,
        phone,
        ...(needTerms ? { agreeTerms: true, marketing: !!agree.marketing } : {}),
      });
      // 캐시를 저장 결과로 바로 바꾼다. 무효화만 하면 홈이 다시 읽기 전 옛 정보(가입 정보 미완료)로 이 화면에 돌려보낸다
      setCache('me', () => me);
      invalidate('me');
      const stores = await api.stores();
      router.replace(stores.length ? '/' : '/onboarding');
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setBusy(false);
    }
  }

  if (me.loading && !me.data)
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner />
      </div>
    );

  return (
    <div className="pt-safe pb-safe mx-auto flex min-h-dvh max-w-lg flex-col px-5">
      <div className="flex h-14 items-center">
        <Logo size={24} />
      </div>
      <div className="flex flex-1 flex-col pt-6">
        <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">{needTerms ? '사장님 정보와 약관을 확인해 주세요' : '사장님 정보를 확인해 주세요'}</h1>
        <p className="mt-2 text-[15px] text-ink-3">로그인한 계정에서 받은 정보예요. 빠진 것만 채워 주세요.</p>

        <div className="mt-8 flex flex-col gap-5">
          <Field label="이름">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="홍길동" autoComplete="name" maxLength={40} />
          </Field>
          <Field label="성별">
            <Segmented className="flex w-full [&>button]:flex-1" value={gender as Gender} onChange={(v) => setGender(v)} options={(['M', 'F'] as Gender[]).map((g) => ({ value: g, label: GENDER_LABEL[g] }))} />
          </Field>
          <Field label="연령대">
            <div className="grid grid-cols-4 gap-2">
              {AGE_RANGES.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => setAge(a)}
                  className={
                    age === a
                      ? 'h-11 rounded-xl border-2 border-brand bg-brand-soft text-[14px] font-bold text-brand-ink'
                      : 'h-11 rounded-xl border border-line bg-card text-[14px] font-medium text-ink-2'
                  }
                >
                  {AGE_LABEL[a]}
                </button>
              ))}
            </div>
          </Field>
          <Field label="휴대폰 번호" error={phone && !phoneOk ? '010-1234-5678 모양으로 적어 주세요' : undefined}>
            <Input inputMode="tel" value={phone} onChange={(e) => setPhone(formatPhone(e.target.value))} placeholder="010-1234-5678" autoComplete="tel" />
          </Field>
        </div>

        {needTerms && (
          <div className="mt-8 overflow-hidden rounded-xl border border-line">
            <button
              type="button"
              onClick={() => setAgree(Object.fromEntries(TERM_ROWS.map((r) => [r.key, !allOn])))}
              className="flex w-full items-center gap-3 bg-muted px-4 py-3.5 text-left text-[15px] font-bold"
            >
              <CheckBox on={allOn} />
              약관 전체 동의
            </button>
            {TERM_ROWS.map((r) => (
              <div key={r.key} className="flex items-center gap-3 px-4 py-3">
                <button type="button" onClick={() => setAgree((m) => ({ ...m, [r.key]: !m[r.key] }))} className="flex min-w-0 flex-1 items-center gap-3 text-left text-[14px]">
                  <CheckBox on={!!agree[r.key]} />
                  <span className="min-w-0">
                    <span className={r.required ? 'text-brand-ink' : 'text-ink-3'}>[{r.required ? '필수' : '선택'}]</span> {r.title}
                  </span>
                </button>
                {r.href && (
                  <Link href={r.href} target="_blank" className="shrink-0 text-ink-3" aria-label={`${r.title} 보기`}>
                    <ChevronRight className="size-5" />
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="mt-6 flex gap-3 rounded-xl bg-muted p-3.5 text-[13px] leading-relaxed text-ink-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ink-3" />
          <span>서비스 안내 · 본인 확인에만 쓰고, 다른 곳에 주지 않아요.</span>
        </div>

        <div className="mt-auto pt-8 pb-4">
          <Button size="lg" block onClick={save} loading={busy} disabled={!ok}>
            다음
          </Button>
        </div>
      </div>
    </div>
  );
}
