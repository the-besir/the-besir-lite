import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { operatorAllowed, resetGoogleKeyCache, verifyGoogleIdToken } from './google-login';
import { AuthService } from './auth.service';

const CLIENT = 'lite-admin.apps.googleusercontent.com';
let priv: KeyLike;
let otherPriv: KeyLike;
let fetchSpy: jest.SpyInstance;

beforeAll(async () => {
  const k = await generateKeyPair('RS256');
  priv = k.privateKey;
  otherPriv = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(k.publicKey)), kid: 'g-kid', alg: 'RS256', use: 'sig' };
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    if ((url as string) === 'https://www.googleapis.com/oauth2/v3/certs')
      return Promise.resolve(new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }));
    return Promise.reject(new Error(`unexpected fetch ${url as string}`));
  });
});
afterAll(() => fetchSpy.mockRestore());
beforeEach(() => resetGoogleKeyCache());

function token(o: { aud?: string; iss?: string; exp?: number; key?: KeyLike; email?: string; verified?: boolean; hd?: string } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ email: o.email ?? 'Boss@Example.co.kr', email_verified: o.verified ?? true, name: '운영자', ...(o.hd ? { hd: o.hd } : {}) })
    .setProtectedHeader({ alg: 'RS256', kid: 'g-kid' })
    .setIssuer(o.iss ?? 'https://accounts.google.com')
    .setAudience(o.aud ?? CLIENT)
    .setSubject('1088')
    .setIssuedAt(now - 10)
    .setExpirationTime(o.exp ?? now + 600)
    .sign(o.key ?? priv);
}

describe('verifyGoogleIdToken', () => {
  it('accepts a valid token (email lower-cased)', async () => {
    const p = await verifyGoogleIdToken(await token({ hd: 'example.co.kr' }), CLIENT);
    expect(p).toEqual({ id: '1088', email: 'boss@example.co.kr', name: '운영자', avatarUrl: null, hd: 'example.co.kr' });
  });
  it('accepts the short issuer form', async () => {
    await expect(verifyGoogleIdToken(await token({ iss: 'accounts.google.com' }), CLIENT)).resolves.toMatchObject({ id: '1088' });
  });
  it.each([
    ['wrong aud', { aud: 'someone-else' }],
    ['wrong iss', { iss: 'https://evil.example.com' }],
    ['expired', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['other key', { key: undefined as unknown as KeyLike, other: true }],
    ['unverified email', { verified: false }],
  ])('rejects %s', async (_n, o) => {
    const t = await token({ ...(o as object), ...((o as { other?: boolean }).other ? { key: otherPriv } : {}) });
    await expect(verifyGoogleIdToken(t, CLIENT)).rejects.toThrow(/구글 로그인 확인/);
  });
});

describe('operatorAllowed', () => {
  const OLD = { ...process.env };
  afterEach(() => (process.env = { ...OLD }));
  it('allows listed emails (any case)', () => {
    process.env.ADMIN_EMAILS = 'a@x.com, Boss@Gmail.com';
    expect(operatorAllowed({ email: 'boss@gmail.com', hd: null })).toBe(true);
    expect(operatorAllowed({ email: 'other@gmail.com', hd: null })).toBe(false);
  });
  it('allows a workspace domain only when hd matches', () => {
    process.env.ADMIN_EMAILS = '';
    process.env.ADMIN_EMAIL_DOMAINS = 'example.co.kr';
    expect(operatorAllowed({ email: 'new@example.co.kr', hd: 'example.co.kr' })).toBe(true);
    // 일반 구글 계정에 회사 주소를 붙인 경우(hd 없음)는 안 된다
    expect(operatorAllowed({ email: 'new@example.co.kr', hd: null })).toBe(false);
    expect(operatorAllowed({ email: 'new@gmail.com', hd: null })).toBe(false);
  });
  it('allows nobody when nothing is set', () => {
    delete process.env.ADMIN_EMAILS;
    delete process.env.ADMIN_EMAIL_DOMAINS;
    expect(operatorAllowed({ email: 'x@y.com', hd: 'y.com' })).toBe(false);
  });
});

describe('AuthService.operatorFromGoogle', () => {
  const G = { id: 'g1', email: 'ops@lite.dev', name: '운영', avatarUrl: null, hd: null };
  type U = { id: string; role: string; email?: string; deletedAt?: Date | null; avatarUrl?: string | null; google?: string };
  function make(users: U[]) {
    const prisma = {
      account: {
        findUnique: jest.fn(({ where }: { where: { provider_providerId: { providerId: string } } }) => {
          const u = users.find((x) => x.google === where.provider_providerId.providerId);
          return Promise.resolve(u ? { id: 'a-' + u.id, user: u } : null);
        }),
        update: jest.fn(() => Promise.resolve({})),
        create: jest.fn(() => Promise.resolve({})),
      },
      user: {
        findFirst: jest.fn(() => Promise.resolve(users.find((u) => u.role === 'OPERATOR' && !u.google && !u.deletedAt && u.email === 'ops@lite.dev') ?? null)),
        update: jest.fn(({ where, data }: { where: { id: string }; data: object }) => Promise.resolve({ ...users.find((u) => u.id === where.id), ...data })),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => Promise.resolve({ id: 'new', ...data })),
      },
    };
    const jwt = { sign: jest.fn(() => 'tok') };
    const account = { me: jest.fn((id: string) => Promise.resolve({ id })) };
    const audit = { log: jest.fn(() => Promise.resolve()) };
    const svc = new AuthService(prisma as never, jwt as never, account as never, audit as never, {} as never, {} as never);
    return { svc, prisma };
  }
  const OLD = { ...process.env };
  afterEach(() => (process.env = { ...OLD }));

  it('logs in an operator already linked to this Google account', async () => {
    const { svc, prisma } = make([{ id: 'u1', role: 'OPERATOR', google: 'g1' }]);
    await expect(svc.operatorFromGoogle(G)).resolves.toMatchObject({ token: 'tok', me: { id: 'u1' } });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
  it('links Google to an existing operator with the same email', async () => {
    const { svc, prisma } = make([{ id: 'u2', role: 'OPERATOR', email: 'ops@lite.dev' }]);
    await expect(svc.operatorFromGoogle(G)).resolves.toMatchObject({ me: { id: 'u2' } });
    expect(prisma.account.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: 'u2', provider: 'google', providerId: 'g1' }) }));
  });
  it('creates an operator only when allowed', async () => {
    process.env.ADMIN_EMAILS = 'ops@lite.dev';
    const { svc, prisma } = make([]);
    await svc.operatorFromGoogle(G);
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ role: 'OPERATOR', accounts: { create: expect.objectContaining({ provider: 'google', providerId: 'g1' }) } }) }),
    );
  });
  it('refuses strangers and never creates an owner', async () => {
    process.env.ADMIN_EMAILS = '';
    const { svc, prisma } = make([]);
    await expect(svc.operatorFromGoogle(G)).rejects.toThrow(/운영자로 등록되지 않은/);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
  it('refuses a linked account that is no longer an operator', async () => {
    const { svc } = make([{ id: 'u3', role: 'OWNER', google: 'g1' }]);
    await expect(svc.operatorFromGoogle(G)).rejects.toThrow(/운영자로 등록되지 않은/);
  });
});
