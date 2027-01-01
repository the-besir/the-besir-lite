import { kakaoPhone, kakaoProfile, kakaoProfileFromToken, kakaoToProfile, kakaoUnlink } from './oauth-providers';

const ENV = { ...process.env };
let fetchSpy: jest.SpyInstance;
let calls: { url: string; init: RequestInit }[];

function reply(map: Record<string, { status?: number; body: unknown }>) {
  calls = [];
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    calls.push({ url: url as string, init: init ?? {} });
    const r = map[url as string];
    if (!r) return Promise.reject(new Error(`unexpected fetch ${url as string}`));
    return Promise.resolve(new Response(JSON.stringify(r.body), { status: r.status ?? 200 }));
  });
}

afterEach(() => {
  fetchSpy?.mockRestore();
  process.env = { ...ENV };
});

describe('kakaoPhone', () => {
  it('turns +82 into a local number', () => {
    expect(kakaoPhone('+82 10-1234-5678')).toBe('010-1234-5678');
    expect(kakaoPhone('+82 010-1234-5678')).toBe('010-1234-5678');
  });
  it('keeps other countries, empty → null', () => {
    expect(kakaoPhone('+1 555-123-4567')).toBe('+1 555-123-4567');
    expect(kakaoPhone(undefined)).toBeNull();
  });
});

describe('kakaoToProfile', () => {
  it('maps a full account', () => {
    expect(
      kakaoToProfile({
        id: 123,
        kakao_account: {
          email: 'Boss@Example.co.kr',
          is_email_valid: true,
          is_email_verified: true,
          phone_number: '+82 10-1111-2222',
          name: '김사장',
          gender: 'female',
          age_range: '30~39',
          profile: { nickname: '사장님', profile_image_url: 'https://k.kakaocdn.net/p.jpg', is_default_image: false },
        },
      }),
    ).toEqual({
      provider: 'kakao',
      id: '123',
      name: '김사장',
      email: 'boss@example.co.kr',
      avatarUrl: 'https://k.kakaocdn.net/p.jpg',
      phone: '010-1111-2222',
      gender: 'F',
      ageRange: '30-39',
    });
  });
  it('drops unverified email and default image', () => {
    const p = kakaoToProfile({
      id: 9,
      kakao_account: { email: 'a@b.c', is_email_verified: false, profile: { nickname: 'n', profile_image_url: 'x', is_default_image: true } },
    });
    expect(p.email).toBeNull();
    expect(p.avatarUrl).toBeNull();
  });
  it('works with only an id (no consent items)', () => {
    expect(kakaoToProfile({ id: 7 })).toEqual({ provider: 'kakao', id: '7', name: null, email: null, avatarUrl: null, phone: null, gender: null, ageRange: null });
  });
});

describe('kakaoProfile', () => {
  it('503 without KAKAO_REST_KEY', async () => {
    delete process.env.KAKAO_REST_KEY;
    await expect(kakaoProfile('c', 'https://x/cb')).rejects.toMatchObject({ status: 503 });
  });

  it('exchanges code then reads the user', async () => {
    process.env.KAKAO_REST_KEY = 'rest';
    process.env.KAKAO_CLIENT_SECRET = 'sec';
    reply({
      'https://kauth.kakao.com/oauth/token': { body: { access_token: 'AT' } },
      'https://kapi.kakao.com/v2/user/me': { body: { id: 42, kakao_account: { profile: { nickname: '김사장' } } } },
    });
    const p = await kakaoProfile('CODE', 'https://lite.example.com/auth/callback/kakao');
    expect(p).toMatchObject({ id: '42', name: '김사장' });
    const body = new URLSearchParams(String(calls[0].init.body));
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      client_id: 'rest',
      redirect_uri: 'https://lite.example.com/auth/callback/kakao',
      code: 'CODE',
      client_secret: 'sec',
    });
    expect((calls[1].init.headers as Record<string, string>).authorization).toBe('Bearer AT');
  });

  it('bad code → 400 with kakao message', async () => {
    process.env.KAKAO_REST_KEY = 'rest';
    reply({
      'https://kauth.kakao.com/oauth/token': {
        status: 400,
        body: { error: 'invalid_grant', error_description: 'authorization code not found for code=CODE' },
      },
    });
    await expect(kakaoProfile('CODE', 'https://x/cb')).rejects.toMatchObject({ status: 400 });
  });
});

describe('kakaoUnlink', () => {
  it('skips without admin key', async () => {
    delete process.env.KAKAO_ADMIN_KEY;
    expect(await kakaoUnlink('42')).toBe('skip');
  });
  it('calls unlink with KakaoAK', async () => {
    process.env.KAKAO_ADMIN_KEY = 'adm';
    reply({ 'https://kapi.kakao.com/v1/user/unlink': { body: { id: 42 } } });
    expect(await kakaoUnlink('42')).toBe('ok');
    const h = calls[0].init.headers as Record<string, string>;
    expect(h.authorization).toBe('KakaoAK adm');
    expect(h['content-type']).toBe('application/x-www-form-urlencoded');
    expect(String(calls[0].init.body)).toBe('target_id_type=user_id&target_id=42');
  });
  it('reports failure without throwing', async () => {
    process.env.KAKAO_ADMIN_KEY = 'adm';
    reply({ 'https://kapi.kakao.com/v1/user/unlink': { status: 401, body: { msg: 'wrong key' } } });
    expect(await kakaoUnlink('42')).toBe('fail');
  });
});

describe('kakaoProfileFromToken (앱에서 카카오톡 로그인)', () => {
  it('uses the 더비서 kakao app id when KAKAO_APP_ID is unset', async () => {
    delete process.env.KAKAO_APP_ID;
    reply({ 'https://kapi.kakao.com/v1/user/access_token_info': { body: { id: 42, app_id: 999 } } });
    await expect(kakaoProfileFromToken('AT')).rejects.toMatchObject({ status: 401 });
  });

  it('rejects a token from another kakao app', async () => {
    process.env.KAKAO_APP_ID = '111';
    reply({ 'https://kapi.kakao.com/v1/user/access_token_info': { body: { id: 42, app_id: 999 } } });
    await expect(kakaoProfileFromToken('AT')).rejects.toMatchObject({ status: 401 });
    expect(calls.some((c) => String(c.url).includes('/v2/user/me'))).toBe(false);
  });

  it('reads the user when the token is ours', async () => {
    process.env.KAKAO_APP_ID = '111';
    reply({
      'https://kapi.kakao.com/v1/user/access_token_info': { body: { id: 42, app_id: 111 } },
      'https://kapi.kakao.com/v2/user/me': { body: { id: 42, kakao_account: { profile: { nickname: '김사장' } } } },
    });
    const p = await kakaoProfileFromToken('AT');
    expect(p).toMatchObject({ id: '42', name: '김사장' });
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer AT');
  });
});
