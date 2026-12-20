/**
 * 푸시 규칙 (순수 함수). 안성깍두기 server/src/notifications/push-rules.ts 를 라이트에 맞게 옮김.
 * 알림을 누르면 앱이 link(앱 안 주소)를 연다. 앱 셸은 link 를 읽고, 웹에는 'lite-push-open' { url } 로 넘긴다.
 * url 도 같이 실어 둔다 (셸이 url 을 먼저 찾게 바뀌어도 그대로 열리게).
 */

/** iOS 번들 ID · 안드로이드 패키지 (APNs topic) */
export const IOS_BUNDLE_DEFAULT = 'kr.thebesir.lite';
export const ANDROID_PACKAGE_DEFAULT = 'kr.thebesir.lite';

/**
 * PushToken 에 sandbox 칸이 없어 platform 에 같이 적는다.
 * 'ios-sandbox' = Xcode 로 깐 개발 빌드(APNs 개발 서버), 'ios' = TestFlight · 앱스토어.
 */
export const IOS_SANDBOX = 'ios-sandbox';

export function storedPlatform(platform: string, sandbox?: boolean): string {
  return platform === 'ios' && sandbox ? IOS_SANDBOX : platform;
}

export function parsePlatform(p: string): { platform: 'ios' | 'android' | 'web' | 'other'; sandbox: boolean } {
  if (p === IOS_SANDBOX) return { platform: 'ios', sandbox: true };
  if (p === 'ios' || p === 'android' || p === 'web') return { platform: p, sandbox: false };
  return { platform: 'other', sandbox: false };
}

export const apnsHost = (sandbox: boolean) => (sandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com');

export interface PushText {
  title: string;
  body?: string;
  link?: string | null;
}

/** 잠금 화면에 보일 만큼만: 제목 80자, 본문 200자. link 는 앱 안 주소('/…')만 */
export function clip(n: PushText): { title: string; body: string; link: string } {
  const cut = (s: string, k: number) => (s.length > k ? `${s.slice(0, k - 1)}…` : s);
  const link = (n.link ?? '').trim();
  return {
    title: cut(n.title.trim(), 80),
    body: cut((n.body ?? '').trim(), 200),
    link: link.startsWith('/') && !link.startsWith('//') ? link : '',
  };
}

export function apnsPayload(n: PushText) {
  const c = clip(n);
  return {
    aps: {
      alert: c.body ? { title: c.title, body: c.body } : { title: c.title },
      sound: 'default',
    },
    link: c.link,
    url: c.link,
  };
}

/** 안드로이드는 데이터 메시지로 보내고 앱(PushService.kt)이 알림을 직접 그린다 */
export function fcmMessage(token: string, n: PushText) {
  const c = clip(n);
  return {
    message: {
      token,
      data: { title: c.title, body: c.body, link: c.link, url: c.link },
      android: { priority: 'high' as const },
    },
  };
}

/** 더 이상 쓸 수 없는 기기 토큰인지 (지우고 다시 보내지 않는다) */
export function deadToken(platform: 'ios' | 'android', status: number, reason: string): boolean {
  if (platform === 'ios')
    return status === 410 || (status === 400 && /BadDeviceToken|DeviceTokenNotForTopic/.test(reason));
  return (
    status === 404 ||
    /UNREGISTERED|registration-token-not-registered/i.test(reason) ||
    (status === 400 && /INVALID_ARGUMENT/.test(reason) && /token/i.test(reason))
  );
}

/** 환경변수의 PEM 키: 줄바꿈을 \n 으로 넣었거나 base64 로 넣었어도 읽는다 */
export function readPem(v: string | undefined | null): string | null {
  const s = (v ?? '').trim();
  if (!s) return null;
  if (s.includes('BEGIN')) return s.replace(/\\n/g, '\n');
  try {
    const d = Buffer.from(s, 'base64').toString('utf8');
    return d.includes('BEGIN') ? d : null;
  } catch {
    return null;
  }
}

/** 환경변수의 JSON: 그대로 넣었거나 base64 로 넣었어도 읽는다 */
export function readJson<T>(v: string | undefined | null): T | null {
  const s = (v ?? '').trim();
  if (!s) return null;
  for (const t of [s, Buffer.from(s, 'base64').toString('utf8')]) {
    try {
      return JSON.parse(t) as T;
    } catch {
      /* 다음 */
    }
  }
  return null;
}
