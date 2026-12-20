import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { APPLE_ISSUER, appleProfile, appleUserName, resetAppleKeyCache, verifyAppleIdToken } from './oauth-providers';

const AUDS = ['kr.thebesir.lite.web', 'kr.thebesir.lite'];
let priv: KeyLike;
let otherPriv: KeyLike;
let fetchSpy: jest.SpyInstance;

beforeAll(async () => {
  const k = await generateKeyPair('RS256');
  priv = k.privateKey;
  otherPriv = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(k.publicKey)), kid: 'test-kid', alg: 'RS256', use: 'sig' };
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    if ((url as string) === 'https://appleid.apple.com/auth/keys')
      return Promise.resolve(new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }));
    return Promise.reject(new Error(`unexpected fetch ${url as string}`));
  });
});

afterAll(() => fetchSpy.mockRestore());
beforeEach(() => resetAppleKeyCache());

function token(o: { aud?: string; iss?: string; exp?: number; kid?: string; key?: KeyLike; email?: string } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ email: o.email ?? 'boss@privaterelay.appleid.com', email_verified: true })
    .setProtectedHeader({ alg: 'RS256', kid: o.kid ?? 'test-kid' })
    .setIssuer(o.iss ?? APPLE_ISSUER)
    .setAudience(o.aud ?? 'kr.thebesir.lite')
    .setSubject('000123.abc.4567')
    .setIssuedAt(now - 10)
    .setExpirationTime(o.exp ?? now + 600)
    .sign(o.key ?? priv);
}

describe('verifyAppleIdToken', () => {
  it('accepts a valid token for any configured audience', async () => {
    const c = await verifyAppleIdToken(await token(), AUDS);
    expect(c.sub).toBe('000123.abc.4567');
    expect(c.email).toBe('boss@privaterelay.appleid.com');
    const c2 = await verifyAppleIdToken(await token({ aud: 'kr.thebesir.lite.web' }), AUDS);
    expect(c2.sub).toBe('000123.abc.4567');
  });

  it('caches the JWKS', async () => {
    fetchSpy.mockClear();
    await verifyAppleIdToken(await token(), AUDS);
    await verifyAppleIdToken(await token(), AUDS);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects wrong aud', async () => {
    await expect(verifyAppleIdToken(await token({ aud: 'com.someone.else' }), AUDS)).rejects.toThrow(
      /애플 로그인 확인/,
    );
  });

  it('rejects expired token', async () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    await expect(verifyAppleIdToken(await token({ exp: past }), AUDS)).rejects.toThrow(/애플 로그인 확인/);
  });

  it('rejects wrong iss', async () => {
    await expect(verifyAppleIdToken(await token({ iss: 'https://evil.example.com' }), AUDS)).rejects.toThrow(
      /애플 로그인 확인/,
    );
  });

  it('rejects a token signed by another key', async () => {
    await expect(verifyAppleIdToken(await token({ key: otherPriv }), AUDS)).rejects.toThrow(/애플 로그인 확인/);
  });

  it('rejects unknown kid', async () => {
    await expect(verifyAppleIdToken(await token({ kid: 'nope' }), AUDS)).rejects.toThrow(/애플 로그인 확인/);
  });
});

describe('appleProfile', () => {
  const saved = process.env.APPLE_CLIENT_ID;
  afterEach(() => {
    process.env.APPLE_CLIENT_ID = saved;
  });

  it('uses sub · email from the id_token and name from user (first login)', async () => {
    process.env.APPLE_CLIENT_ID = AUDS.join(', ');
    const p = await appleProfile({
      idToken: await token(),
      user: JSON.stringify({ name: { firstName: '길동', lastName: '홍' }, email: 'x@y.z' }),
      redirectUri: '',
    });
    expect(p).toMatchObject({
      provider: 'apple',
      id: '000123.abc.4567',
      name: '홍길동',
      email: 'boss@privaterelay.appleid.com',
    });
  });

  it('refuses when APPLE_CLIENT_ID is missing', async () => {
    process.env.APPLE_CLIENT_ID = '';
    await expect(appleProfile({ idToken: await token(), redirectUri: '' })).rejects.toThrow(/APPLE_CLIENT_ID/);
  });
});

describe('appleUserName', () => {
  it('joins names', () => {
    expect(appleUserName('{"name":{"firstName":"Jane","lastName":"Doe"}}')).toBe('Jane Doe');
    expect(appleUserName({ name: { firstName: '길동', lastName: '홍' } })).toBe('홍길동');
    expect(appleUserName(undefined)).toBeNull();
    expect(appleUserName('not json')).toBeNull();
  });
});
