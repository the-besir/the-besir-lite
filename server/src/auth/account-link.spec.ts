import { AuthService } from './auth.service';
import type { SocialProfile } from './oauth-providers';

/** 카카오 · 네이버 연락처가 같으면 한 사람 (User 1 : N Account) */
type U = { id: string; role: string; name: string; phone: string | null; phoneVerified: boolean; gender: string | null; ageRange: string | null; email: string | null; deletedAt: Date | null; createdAt: Date };
type A = { id: string; userId: string; provider: string; providerId: string; email: string | null; phone: string | null };

function make(users: U[], accounts: A[]) {
  const prisma = {
    account: {
      findUnique: jest.fn(({ where }: { where: { provider_providerId: { provider: string; providerId: string } } }) => {
        const k = where.provider_providerId;
        const a = accounts.find((x) => x.provider === k.provider && x.providerId === k.providerId);
        return Promise.resolve(a ? { ...a, user: users.find((u) => u.id === a.userId) } : null);
      }),
      create: jest.fn(({ data }: { data: A }) => (accounts.push({ ...data, id: `a${accounts.length + 1}` }), Promise.resolve(data))),
      update: jest.fn(() => Promise.resolve({})),
    },
    user: {
      findFirst: jest.fn(({ where }: { where: { OR: ({ phone: string; phoneVerified: boolean } | { email: { equals: string } })[] } }) => {
        const hit = (u: U) =>
          where.OR.some((c) => ('phone' in c ? u.phone === c.phone && u.phoneVerified === c.phoneVerified : !!u.email && u.email.toLowerCase() === c.email.equals.toLowerCase()));
        return Promise.resolve(users.filter((u) => u.role === 'OWNER' && !u.deletedAt && hit(u)).sort((a, b) => +a.createdAt - +b.createdAt)[0] ?? null);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<U> }) => {
        const u = users.find((x) => x.id === where.id)!;
        Object.assign(u, data);
        return Promise.resolve(u);
      }),
      create: jest.fn(({ data }: { data: Partial<U> & { accounts?: { create: A } } }) => {
        const { accounts: acc, ...rest } = data as Partial<U> & { accounts?: { create: A }; subscription?: unknown };
        delete (rest as { subscription?: unknown }).subscription;
        const u = { id: `u${users.length + 1}`, deletedAt: null, createdAt: new Date(), ...rest } as U;
        users.push(u);
        if (acc) accounts.push({ ...acc.create, id: `a${accounts.length + 1}`, userId: u.id });
        return Promise.resolve(u);
      }),
    },
  };
  const jwt = { sign: jest.fn(() => 'tok') };
  const account = { me: jest.fn((id: string) => Promise.resolve({ id })) };
  const audit = { log: jest.fn(() => Promise.resolve()) };
  return { svc: new AuthService(prisma as never, jwt as never, account as never, audit as never, {} as never, {} as never), users, accounts, audit };
}

const apple = (id: string, email: string | null): SocialProfile => ({ provider: 'apple', id, name: null, email, avatarUrl: null, phone: null, gender: null, ageRange: null });
const naver = (id: string, phone: string | null): SocialProfile => ({ provider: 'naver', id, name: '김사장', email: null, avatarUrl: null, phone, gender: 'F', ageRange: '30-39' });
const kakao = (id: string, phone: string | null): SocialProfile => ({ provider: 'kakao', id, name: 'qppk', email: null, avatarUrl: null, phone, gender: null, ageRange: null });
const owner = (o: Partial<U>): U => ({ id: 'u1', role: 'OWNER', name: '김사장', phone: '010-1111-2222', phoneVerified: true, gender: 'F', ageRange: '30-39', email: null, deletedAt: null, createdAt: new Date(0), ...o });

describe('로그인 수단 묶기 (연락처)', () => {
  it('처음이면 새 사장님 + 로그인 수단 하나, 받은 번호는 확인된 번호', async () => {
    const { svc, users, accounts } = make([], []);
    const r = await svc.loginWith(naver('n1', '010-1111-2222'));
    expect(r.isNew).toBe(true);
    expect(users[0]).toMatchObject({ phone: '010-1111-2222', phoneVerified: true });
    expect(accounts).toEqual([expect.objectContaining({ provider: 'naver', providerId: 'n1', userId: users[0].id })]);
  });

  it('네이버로 가입한 사람이 같은 번호의 카카오로 들어오면 같은 사람에 카카오를 붙인다', async () => {
    const { svc, users, accounts, audit } = make([owner({})], [{ id: 'a1', userId: 'u1', provider: 'naver', providerId: 'n1', email: null, phone: '010-1111-2222' }]);
    const r = await svc.loginWith(kakao('k1', '010-1111-2222'));
    expect(r).toMatchObject({ isNew: false, linked: true, me: { id: 'u1' } });
    expect(users).toHaveLength(1);
    expect(accounts.filter((a) => a.userId === 'u1').map((a) => a.provider).sort()).toEqual(['kakao', 'naver']);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'user.link' }));
  });

  it('두 번째부터는 붙인 로그인 수단으로 바로 같은 사람', async () => {
    const { svc, users } = make([owner({})], [{ id: 'a2', userId: 'u1', provider: 'kakao', providerId: 'k1', email: null, phone: null }]);
    const r = await svc.loginWith(kakao('k1', null));
    expect(r).toMatchObject({ isNew: false, linked: false, me: { id: 'u1' } });
    expect(users).toHaveLength(1);
  });

  it('직접 적은(확인 안 된) 번호와는 합치지 않는다', async () => {
    const { svc, users } = make([owner({ phoneVerified: false })], []);
    const r = await svc.loginWith(naver('n9', '010-1111-2222'));
    expect(r.isNew).toBe(true);
    expect(users).toHaveLength(2);
  });

  it('번호가 없으면(카카오 비즈 앱 전) 합치지 않고 새 사장님', async () => {
    const { svc, users } = make([owner({})], []);
    const r = await svc.loginWith(kakao('k2', null));
    expect(r.isNew).toBe(true);
    expect(users).toHaveLength(2);
  });

  it('탈퇴한 사람과는 합치지 않는다', async () => {
    const { svc, users } = make([owner({ deletedAt: new Date() })], []);
    await svc.loginWith(naver('n2', '010-1111-2222'));
    expect(users).toHaveLength(2);
  });

  it('붙일 때 빈 가입 정보만 채우고, 직접 적은 같은 번호는 확인된 것으로', async () => {
    const u = owner({ id: 'u1', phone: '010-1111-2222', phoneVerified: false, gender: null, ageRange: null, name: 'qppk' });
    const { svc } = make([u], [{ id: 'a1', userId: 'u1', provider: 'kakao', providerId: 'k1', email: null, phone: null }]);
    // 같은 사람이 카카오로 들어와 번호를 직접 적었고, 나중에 그 카카오가 번호를 주기 시작한 경우
    await svc.loginWith({ ...kakao('k1', '010-1111-2222'), gender: 'M', ageRange: '40-49' });
    expect(u).toMatchObject({ phoneVerified: true, gender: 'M', ageRange: '40-49', name: 'qppk' });
  });

  it('여러 명이 같은 확인된 번호면 가장 먼저 가입한 사람', async () => {
    const { svc } = make([owner({ id: 'u2', createdAt: new Date(5) }), owner({ id: 'u1', createdAt: new Date(1) })], []);
    const r = await svc.loginWith(kakao('k3', '010-1111-2222'));
    expect(r.me).toMatchObject({ id: 'u1' });
  });

  it('이메일이 같으면 같은 사람: 카카오로 가입 → 같은 이메일의 애플로 들어오면 애플을 붙인다', async () => {
    const { svc, users, accounts, audit } = make([owner({ phone: null, phoneVerified: false, email: 'boss@example.com' })], [{ id: 'a1', userId: 'u1', provider: 'kakao', providerId: 'k1', email: 'boss@example.com', phone: null }]);
    const r = await svc.loginWith(apple('ap1', 'Boss@Example.com'));
    expect(r).toMatchObject({ isNew: false, linked: true, me: { id: 'u1' } });
    expect(users).toHaveLength(1);
    expect(accounts.map((a) => a.provider).sort()).toEqual(['apple', 'kakao']);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'user.link', diff: { provider: 'apple', by: 'email' } }));
  });

  it('번호는 다르고 이메일만 같아도 같은 사람, 비어 있던 번호는 채운다', async () => {
    const u = owner({ phone: null, phoneVerified: false, email: 'boss@example.com' });
    const { svc, users } = make([u], []);
    await svc.loginWith({ ...naver('n5', '010-9999-8888'), email: 'boss@example.com' });
    expect(users).toHaveLength(1);
    expect(u).toMatchObject({ phone: '010-9999-8888', phoneVerified: true });
  });

  it('이메일도 번호도 다르면 새 사장님', async () => {
    const { svc, users } = make([owner({ email: 'a@example.com' })], []);
    const r = await svc.loginWith({ ...naver('n6', '010-3333-4444'), email: 'b@example.com' });
    expect(r.isNew).toBe(true);
    expect(users).toHaveLength(2);
  });
});
