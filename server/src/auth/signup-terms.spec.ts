import { AuthService } from './auth.service';
import { agreedTagsOf, kakaoProfile } from './oauth-providers';
import type { SocialProfile } from './oauth-providers';

/** 카카오 · 네이버 간편가입: 로그인 동의 화면에서 동의한 약관을 동의 항목으로 남긴다 */
describe('agreedTagsOf', () => {
  it('카카오 v2: agreed 가 false 인 것은 뺀다', () => {
    expect(
      agreedTagsOf({
        id: 1,
        service_terms: [
          { tag: 'service_terms', required: true, agreed: true },
          { tag: 'privacy', required: true, agreed: true },
          { tag: 'third_party', required: true, agreed: true },
          { tag: 'marketing', required: false, agreed: false },
          { tag: 'user_age_check', required: true, agreed: true },
        ],
      }),
    ).toEqual(['service_terms', 'privacy', 'third_party', 'user_age_check']);
  });
  it('카카오 v1 · 네이버 모양도 읽는다', () => {
    expect(agreedTagsOf({ user_id: 1, allowed_service_terms: [{ tag: 'privacy', agreed_at: 'x' }] })).toEqual(['privacy']);
    expect(agreedTagsOf({ result: 'success', agreementInfos: [{ termCode: 'service_terms' }, { termCode: 'third_party' }] })).toEqual(['service_terms', 'third_party']);
  });
  it('모르는 모양이면 빈 목록', () => {
    expect(agreedTagsOf(null)).toEqual([]);
    expect(agreedTagsOf({ foo: 1 })).toEqual([]);
  });
});

describe('kakaoProfile 약관', () => {
  const ENV = { ...process.env };
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...ENV };
  });
  const mock = (terms: { status: number; body: unknown }) =>
    jest.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const map: Record<string, { status: number; body: unknown }> = {
        'https://kauth.kakao.com/oauth/token': { status: 200, body: { access_token: 'AT' } },
        'https://kapi.kakao.com/v2/user/me': { status: 200, body: { id: 42 } },
        'https://kapi.kakao.com/v2/user/service_terms': terms,
      };
      const r = map[url as string];
      return Promise.resolve(new Response(JSON.stringify(r.body), { status: r.status }));
    });
  it('동의한 태그를 붙인다', async () => {
    process.env.KAKAO_REST_KEY = 'rest';
    mock({ status: 200, body: { service_terms: [{ tag: 'privacy', agreed: true }] } });
    expect((await kakaoProfile('C', 'https://x/cb')).agreedTerms).toEqual(['privacy']);
  });
  it('약관 조회가 실패해도 로그인은 된다', async () => {
    process.env.KAKAO_REST_KEY = 'rest';
    mock({ status: 403, body: { msg: 'not kakao sync' } });
    const p = await kakaoProfile('C', 'https://x/cb');
    expect(p.id).toBe('42');
    expect(p.agreedTerms).toBeUndefined();
  });
});

describe('loginWith 간편가입 약관 저장', () => {
  function make(existing: { kind: string; agreed: boolean }[] = []) {
    const consents = [...existing];
    const prisma = {
      account: { findUnique: jest.fn(() => Promise.resolve(null)), create: jest.fn(), update: jest.fn() },
      user: {
        findFirst: jest.fn(() => Promise.resolve(null)),
        create: jest.fn(() => Promise.resolve({ id: 'u1', role: 'OWNER' })),
        update: jest.fn(),
      },
      consent: {
        findMany: jest.fn(() => Promise.resolve(consents)),
        upsert: jest.fn(({ create }: { create: { kind: string; agreed: boolean } }) => (consents.push(create), Promise.resolve(create))),
      },
    };
    const audit = { log: jest.fn(() => Promise.resolve()) };
    const svc = new AuthService(prisma as never, { sign: () => 'tok' } as never, { me: (id: string) => Promise.resolve({ id }) } as never, audit as never, {} as never, {} as never);
    return { svc, prisma, audit };
  }
  const p = (agreedTerms?: string[]): SocialProfile => ({ provider: 'kakao', id: 'k1', name: null, email: null, avatarUrl: null, phone: null, gender: null, ageRange: null, ...(agreedTerms ? { agreedTerms } : {}) });

  it('세 약관을 동의로 남기고 만 14세 확인은 기록에만', async () => {
    const { svc, prisma, audit } = make();
    await svc.loginWith(p(['service_terms', 'privacy', 'third_party', 'user_age_check', 'unknown']));
    expect(prisma.consent.upsert.mock.calls.map((c) => (c[0] as { create: { kind: string } }).create.kind)).toEqual(['terms', 'privacy', 'thirdParty']);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'consent.agree', diff: expect.objectContaining({ via: 'kakao', kinds: ['terms', 'privacy', 'thirdParty'] }) }));
  });
  it('이미 동의한 것은 다시 쓰지 않는다', async () => {
    const { svc, prisma } = make([{ kind: 'terms', agreed: true }, { kind: 'privacy', agreed: true }, { kind: 'thirdParty', agreed: false }]);
    await svc.loginWith(p(['service_terms', 'privacy', 'third_party']));
    expect(prisma.consent.upsert).toHaveBeenCalledTimes(1);
  });
  it('약관 정보가 없으면 동의를 건드리지 않는다', async () => {
    const { svc, prisma } = make();
    await svc.loginWith(p());
    expect(prisma.consent.findMany).not.toHaveBeenCalled();
  });
});

describe('가입 정보 화면 약관 동의 (애플 등)', () => {
  function make(agreedKinds: string[]) {
    const consents = agreedKinds.map((kind) => ({ kind, agreed: true }));
    const prisma = {
      user: { findUniqueOrThrow: jest.fn(() => Promise.resolve({ id: 'u1', role: 'OWNER', email: null })) },
      consent: {
        findMany: jest.fn(() => Promise.resolve(consents)),
        upsert: jest.fn(({ create }: { create: { kind: string; agreed: boolean } }) => (consents.push(create), Promise.resolve(create))),
      },
    };
    const account = {
      termsAgreed: jest.fn(() => Promise.resolve(['terms', 'privacy', 'thirdParty'].every((k) => consents.some((c) => c.kind === k && c.agreed)))),
      updateProfile: jest.fn(() => Promise.resolve({ id: 'u1' })),
    };
    const audit = { log: jest.fn(() => Promise.resolve()) };
    const svc = new AuthService(prisma as never, {} as never, account as never, audit as never, {} as never, {} as never);
    return { svc, prisma, account, audit };
  }
  const base = { name: '김사장', gender: 'F' as const, ageRange: '30-39' as const, phone: '010-1111-2222' };

  it('동의 기록이 없는데 동의하지 않으면 저장하지 않는다', async () => {
    const { svc, account } = make([]);
    await expect(svc.saveProfile('u1', base)).rejects.toMatchObject({ status: 400 });
    expect(account.updateProfile).not.toHaveBeenCalled();
  });

  it('동의하면 필수 세 가지 + 마케팅을 남기고 만 14세는 기록에', async () => {
    const { svc, prisma, audit } = make([]);
    await svc.saveProfile('u1', { ...base, agreeTerms: true, marketing: false });
    const kinds = prisma.consent.upsert.mock.calls.map((c) => (c[0] as { create: { kind: string; agreed: boolean } }).create);
    expect(kinds).toEqual([
      { userId: 'u1', kind: 'terms', agreed: true, version: expect.any(String) },
      { userId: 'u1', kind: 'privacy', agreed: true, version: expect.any(String) },
      { userId: 'u1', kind: 'thirdParty', agreed: true, version: expect.any(String) },
      { userId: 'u1', kind: 'marketing', agreed: false, version: expect.any(String) },
    ]);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ diff: expect.objectContaining({ via: 'signup', age14: true }) }));
  });

  it('카카오 · 네이버에서 이미 동의했으면 약관 없이 저장된다', async () => {
    const { svc, account, prisma } = make(['terms', 'privacy', 'thirdParty']);
    await svc.saveProfile('u1', base);
    expect(account.updateProfile).toHaveBeenCalled();
    expect(prisma.consent.upsert).not.toHaveBeenCalled();
  });
});
