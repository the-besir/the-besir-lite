import { EventEmitter } from 'node:events';
import { generateKeyPairSync } from 'node:crypto';

/** APNs HTTP/2 를 가짜로: 다음 응답(상태 · 본문)과 받은 요청을 기록한다 */
const apns = {
  next: { status: 200, body: '' },
  hosts: [] as string[],
  requests: [] as { headers: Record<string, string>; body: string }[],
};
jest.mock('node:http2', () => ({
  connect: (url: string) => {
    apns.hosts.push(url);
    const s = new EventEmitter() as EventEmitter & Record<string, unknown>;
    Object.assign(s, {
      closed: false,
      destroyed: false,
      setTimeout: () => undefined,
      unref: () => undefined,
      close: () => undefined,
      request: (headers: Record<string, string>) => {
        const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
        Object.assign(req, {
          setTimeout: () => undefined,
          close: () => undefined,
          end: (body: string) => {
            apns.requests.push({ headers, body });
            setImmediate(() => {
              req.emit('response', { ':status': apns.next.status });
              if (apns.next.body) req.emit('data', Buffer.from(apns.next.body));
              req.emit('end');
            });
          },
        });
        return req;
      },
    });
    return s;
  },
}));

import { NotificationsService } from './notifications.service';
import { DevicePushProvider } from './push';
import { apnsPayload, deadToken, fcmMessage, parsePlatform, storedPlatform } from './push-rules';

const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const P8 = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SA = {
  project_id: 'lite-test',
  client_email: 'push@lite-test.iam.gserviceaccount.com',
  private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
};

const ENV_KEYS = [
  'APNS_KEY',
  'APNS_KEY_ID',
  'APNS_TEAM_ID',
  'APNS_BUNDLE_ID',
  'FCM_SERVICE_ACCOUNT',
  'FCM_ANDROID_PACKAGE',
];
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
function setKeys(on: boolean) {
  for (const k of ENV_KEYS) delete process.env[k];
  if (!on) return;
  process.env.APNS_KEY = Buffer.from(P8).toString('base64');
  process.env.APNS_KEY_ID = 'KEY1234567';
  process.env.APNS_TEAM_ID = 'TEAM123456';
  process.env.FCM_SERVICE_ACCOUNT = JSON.stringify(SA);
}

let fcmNext: { status: number; body: unknown } = { status: 200, body: { name: 'projects/x/messages/1' } };
let fetchSpy: jest.SpyInstance;
const fcmBodies: any[] = [];

beforeEach(() => {
  apns.hosts = [];
  apns.requests = [];
  apns.next = { status: 200, body: '' };
  fcmBodies.length = 0;
  fcmNext = { status: 200, body: { name: 'projects/x/messages/1' } };
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const u = url as string;
    if (u === 'https://oauth2.googleapis.com/token')
      return Promise.resolve(new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 })));
    if (u.startsWith('https://fcm.googleapis.com/v1/projects/lite-test/messages:send')) {
      fcmBodies.push(JSON.parse(init?.body as string));
      return Promise.resolve(new Response(JSON.stringify(fcmNext.body), { status: fcmNext.status }));
    }
    return Promise.reject(new Error(`unexpected fetch ${u}`));
  });
});
afterEach(() => fetchSpy.mockRestore());
afterAll(() => {
  for (const k of ENV_KEYS)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
});

const MSG = { title: '부정 리뷰', body: '새 부정 리뷰가 있어요', link: '/inbox?sentiment=neg' };

describe('push rules', () => {
  it('stores sandbox in platform', () => {
    expect(storedPlatform('ios', true)).toBe('ios-sandbox');
    expect(storedPlatform('ios', false)).toBe('ios');
    expect(storedPlatform('android', true)).toBe('android');
    expect(parsePlatform('ios-sandbox')).toEqual({ platform: 'ios', sandbox: true });
  });
  it('payload carries link and url (in-app path only)', () => {
    expect(apnsPayload(MSG)).toMatchObject({ link: MSG.link, url: MSG.link });
    expect(fcmMessage('t', MSG).message.data).toMatchObject({ link: MSG.link, url: MSG.link });
    expect(apnsPayload({ ...MSG, link: 'https://evil.example.com' }).url).toBe('');
  });
  it('dead token rules', () => {
    expect(deadToken('ios', 410, 'Unregistered')).toBe(true);
    expect(deadToken('ios', 400, 'BadDeviceToken')).toBe(true);
    expect(deadToken('ios', 500, 'InternalServerError')).toBe(false);
    expect(deadToken('android', 404, 'NOT_FOUND UNREGISTERED')).toBe(true);
    expect(deadToken('android', 503, 'UNAVAILABLE')).toBe(false);
  });
});

describe('DevicePushProvider', () => {
  it('without keys only logs (no network)', async () => {
    setKeys(false);
    const p = new DevicePushProvider();
    expect(await p.send({ token: 'a'.repeat(64), platform: 'ios' }, MSG)).toEqual({ ok: true });
    expect(await p.send({ token: 'b'.repeat(64), platform: 'android' }, MSG)).toEqual({ ok: true });
    expect(apns.requests).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('APNs: sandbox token goes to the sandbox host with bundle topic', async () => {
    setKeys(true);
    const p = new DevicePushProvider();
    expect(await p.send({ token: 'abc123', platform: 'ios-sandbox' }, MSG)).toEqual({ ok: true });
    expect(await p.send({ token: 'abc123', platform: 'ios' }, MSG)).toEqual({ ok: true });
    expect(apns.hosts).toEqual(['https://api.sandbox.push.apple.com', 'https://api.push.apple.com']);
    const r = apns.requests[0];
    expect(r.headers[':path']).toBe('/3/device/abc123');
    expect(r.headers['apns-topic']).toBe('kr.thebesir.lite');
    expect(r.headers.authorization).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(JSON.parse(r.body)).toMatchObject({ url: MSG.link, aps: { alert: { title: MSG.title } } });
  });

  it('APNs 410 → dead', async () => {
    setKeys(true);
    apns.next = { status: 410, body: JSON.stringify({ reason: 'Unregistered' }) };
    expect(await new DevicePushProvider().send({ token: 'x', platform: 'ios' }, MSG)).toEqual({
      ok: false,
      dead: true,
    });
  });

  it('APNs 400 BadDeviceToken → dead, 500 → not dead', async () => {
    setKeys(true);
    const p = new DevicePushProvider();
    apns.next = { status: 400, body: JSON.stringify({ reason: 'BadDeviceToken' }) };
    expect(await p.send({ token: 'x', platform: 'ios' }, MSG)).toEqual({ ok: false, dead: true });
    apns.next = { status: 500, body: JSON.stringify({ reason: 'InternalServerError' }) };
    expect(await p.send({ token: 'x', platform: 'ios' }, MSG)).toEqual({ ok: false, dead: false });
  });

  it('FCM: sends a data message with url and package', async () => {
    setKeys(true);
    expect(await new DevicePushProvider().send({ token: 'fcm-1', platform: 'android' }, MSG)).toEqual({ ok: true });
    expect(fcmBodies[0].message).toMatchObject({
      token: 'fcm-1',
      data: { title: MSG.title, url: MSG.link, link: MSG.link },
      android: { priority: 'high', restricted_package_name: 'kr.thebesir.lite' },
    });
  });

  it('FCM UNREGISTERED → dead', async () => {
    setKeys(true);
    fcmNext = {
      status: 404,
      body: {
        error: {
          status: 'NOT_FOUND',
          message: 'Requested entity was not found.',
          details: [{ errorCode: 'UNREGISTERED' }],
        },
      },
    };
    expect(await new DevicePushProvider().send({ token: 'fcm-1', platform: 'android' }, MSG)).toEqual({
      ok: false,
      dead: true,
    });
  });
});

describe('NotificationsService token cleanup', () => {
  function fakePrisma(tokens: { id: string; token: string; platform: string }[]) {
    return {
      user: { findUnique: jest.fn().mockResolvedValue({ notify: null, deletedAt: null }) },
      notification: { create: jest.fn().mockResolvedValue({}) },
      pushToken: {
        findMany: jest.fn().mockResolvedValue(tokens),
        delete: jest.fn().mockResolvedValue({}),
      },
    };
  }

  it('removes tokens the provider reports as invalid and keeps the rest', async () => {
    setKeys(true);
    const prisma = fakePrisma([
      { id: 't-ios-dead', token: 'dead-ios', platform: 'ios' },
      { id: 't-android-dead', token: 'dead-android', platform: 'android' },
      { id: 't-ios-ok', token: 'ok-ios', platform: 'ios-sandbox' },
    ]);
    const provider = new DevicePushProvider();
    const real = provider.send.bind(provider);
    jest.spyOn(provider, 'send').mockImplementation((t, m) => {
      apns.next =
        t.token === 'dead-ios' ? { status: 410, body: '{"reason":"Unregistered"}' } : { status: 200, body: '' };
      fcmNext =
        t.token === 'dead-android'
          ? { status: 404, body: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } } }
          : fcmNext;
      return real(t, m);
    });
    const svc = new NotificationsService(prisma as any, provider);
    await svc.notify('u1', 'review.bad', MSG);
    const deleted = prisma.pushToken.delete.mock.calls.map((c) => c[0].where.id);
    expect(deleted.sort()).toEqual(['t-android-dead', 't-ios-dead']);
    expect(prisma.notification.create).toHaveBeenCalled();
  });
});
