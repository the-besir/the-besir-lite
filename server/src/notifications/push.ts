import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { createSign } from 'node:crypto';
import { connect, type ClientHttp2Session } from 'node:http2';
import {
  ANDROID_PACKAGE_DEFAULT,
  apnsHost,
  apnsPayload,
  deadToken,
  fcmMessage,
  IOS_BUNDLE_DEFAULT,
  parsePlatform,
  readJson,
  readPem,
} from './push-rules';

export interface PushMessage {
  title: string;
  body: string;
  link?: string | null;
}

export interface PushTarget {
  token: string;
  /** 'ios' · 'ios-sandbox' · 'android' · 'web' (push-rules storedPlatform) */
  platform: string;
}

/** 기기 푸시 공급자. dead 면 지운 앱의 토큰으로 보고 지운다 */
export interface PushProvider {
  readonly name: string;
  send(t: PushTarget, m: PushMessage): Promise<{ ok: boolean; dead?: boolean }>;
}

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

interface SendResult {
  ok: boolean;
  status: number;
  reason: string;
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');
const envOf = (k: string) => process.env[k]?.trim() || '';

/**
 * 기기 푸시 (안성깍두기 push.service.ts 이식).
 * - iOS: APNs HTTP/2 토큰 인증 (APNS_KEY_ID · APNS_TEAM_ID · APNS_KEY = Apple 개발자 Keys 의 .p8).
 *   개발 빌드(sandbox) 토큰은 api.sandbox.push.apple.com, 나머지는 api.push.apple.com
 * - Android: FCM HTTP v1 (FCM_SERVICE_ACCOUNT = Firebase 서비스 계정 JSON 또는 base64)
 * 키가 없는 쪽은 보내지 않고 로그만 남긴다(알림함에는 그대로 남는다).
 */
@Injectable()
export class DevicePushProvider implements PushProvider, OnModuleDestroy {
  readonly name = 'device';
  private readonly logger = new Logger('Push');
  private readonly apnsKey = readPem(process.env.APNS_KEY);
  private readonly apnsKeyId = envOf('APNS_KEY_ID');
  private readonly apnsTeam = envOf('APNS_TEAM_ID');
  private readonly bundle = envOf('APNS_BUNDLE_ID') || IOS_BUNDLE_DEFAULT;
  private readonly androidPackage = envOf('FCM_ANDROID_PACKAGE') || ANDROID_PACKAGE_DEFAULT;
  private readonly fcm = readJson<ServiceAccount>(process.env.FCM_SERVICE_ACCOUNT);
  private apnsJwt: { at: number; v: string } | null = null;
  private fcmToken: { exp: number; v: string } | null = null;
  private readonly sessions = new Map<string, ClientHttp2Session>();

  get status() {
    return {
      ios: !!(this.apnsKey && this.apnsKeyId && this.apnsTeam),
      android: !!(this.fcm?.private_key && this.fcm.client_email && this.fcm.project_id),
    };
  }

  onModuleDestroy() {
    for (const s of this.sessions.values()) s.close();
  }

  async send(t: PushTarget, m: PushMessage): Promise<{ ok: boolean; dead?: boolean }> {
    const { platform, sandbox } = parsePlatform(t.platform);
    if ((platform !== 'ios' && platform !== 'android') || !this.status[platform]) {
      this.logger.log(`[${t.platform}] ${t.token.slice(0, 10)}… ${m.title} — ${m.body}`);
      return { ok: true };
    }
    try {
      const r = platform === 'ios' ? await this.apns(t.token, sandbox, m) : await this.fcmSend(t.token, m);
      if (r.ok) return { ok: true };
      const dead = deadToken(platform, r.status, r.reason);
      if (!dead) this.logger.warn(`푸시 실패 ${t.platform} ${r.status} ${r.reason}`);
      return { ok: false, dead };
    } catch (e) {
      this.logger.warn(`푸시 실패 ${t.platform}: ${(e as Error).message}`);
      return { ok: false, dead: false };
    }
  }

  // ───────── APNs

  private apnsToken() {
    // Apple 은 20분~1시간마다 새 토큰을 바란다
    if (this.apnsJwt && Date.now() - this.apnsJwt.at < 40 * 60_000) return this.apnsJwt.v;
    const head = b64url(JSON.stringify({ alg: 'ES256', kid: this.apnsKeyId }));
    const body = b64url(JSON.stringify({ iss: this.apnsTeam, iat: Math.floor(Date.now() / 1000) }));
    const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key: this.apnsKey!, dsaEncoding: 'ieee-p1363' });
    this.apnsJwt = { at: Date.now(), v: `${head}.${body}.${b64url(sig)}` };
    return this.apnsJwt.v;
  }

  private session(host: string) {
    const cur = this.sessions.get(host);
    if (cur && !cur.closed && !cur.destroyed) return cur;
    const s = connect(`https://${host}`);
    s.on('error', () => this.sessions.delete(host));
    s.on('close', () => this.sessions.delete(host));
    s.setTimeout(10 * 60_000, () => s.close());
    s.unref?.();
    this.sessions.set(host, s);
    return s;
  }

  private apns(token: string, sandbox: boolean, n: PushMessage) {
    const body = JSON.stringify(apnsPayload(n));
    return new Promise<SendResult>((resolve, reject) => {
      const req = this.session(apnsHost(sandbox)).request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${this.apnsToken()}`,
        'apns-topic': this.bundle,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'content-type': 'application/json',
      });
      let status = 0;
      let data = '';
      req.setTimeout(15_000, () => req.close());
      req.on('response', (h) => (status = Number(h[':status'] ?? 0)));
      req.on('data', (c: Buffer) => (data += c.toString()));
      req.on('end', () => {
        let reason = '';
        try {
          reason = (JSON.parse(data || '{}') as { reason?: string }).reason ?? '';
        } catch {
          reason = data;
        }
        resolve({ ok: status === 200, status, reason });
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  // ───────── FCM

  private async fcmAccess() {
    if (this.fcmToken && this.fcmToken.exp - Date.now() > 5 * 60_000) return this.fcmToken.v;
    const sa = this.fcm!;
    const now = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const body = b64url(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    );
    const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(sa.private_key.replace(/\\n/g, '\n'));
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${head}.${body}.${b64url(sig)}`,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
    };
    if (!r.ok || !j.access_token) throw new Error(`FCM 인증 실패: ${j.error_description ?? r.status}`);
    this.fcmToken = { v: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return this.fcmToken.v;
  }

  private async fcmSend(token: string, n: PushMessage): Promise<SendResult> {
    const msg = fcmMessage(token, n);
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${this.fcm!.project_id}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.fcmAccess()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: { ...msg.message, android: { ...msg.message.android, restricted_package_name: this.androidPackage } },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (r.ok) return { ok: true, status: r.status, reason: '' };
    const j = (await r.json().catch(() => ({}))) as {
      error?: { status?: string; message?: string; details?: { errorCode?: string }[] };
    };
    const reason = [j.error?.status, ...(j.error?.details ?? []).map((x) => x.errorCode), j.error?.message]
      .filter(Boolean)
      .join(' ');
    return { ok: false, status: r.status, reason };
  }
}
