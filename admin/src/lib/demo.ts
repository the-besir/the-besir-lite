'use client';

/** 운영자 콘솔 데모 데이터 (서버 없이 화면 확인용) */
import { PLANS, type AdminConnection, type AdminOwner, type AdminSummary, type AiUsageRow, type ChannelKey, type ConnectionStatus, type JobRow, type Payment, type PlanKey, type PostTemplate, type SubscriptionStatus, type ToneTemplate, type Worker } from '@lite/shared';
import type { AdminApi } from './api';

const D = 86_400_000;
const now = Date.now();
const iso = (t: number) => new Date(t).toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 고정 난수 (새로고침해도 같은 데이터)
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];

const NAMES = ['김온기', '박민지', '이도윤', '최서연', '정하준', '강지우', '조수아', '윤시우', '장예린', '임건우', '한소희', '오태양', '서하늘', '신유나', '권도현', '황보람', '안세영', '송지호', '전다은', '홍길순'];
const SHOPS = ['온기식당', '망원커피', '성수 브런치', '해운대 횟집', '연남 파스타', '을지로 호프', '판교 샐러드', '대구 막창', '전주 비빔', '광안리 피자', '분당 베이커리', '홍대 라멘', '부산 돼지국밥', '제주 흑돼지', '수원 치킨', '인천 짬뽕', '목동 떡볶이', '잠실 스시', '일산 카페', '송도 버거'];

const owners: AdminOwner[] = NAMES.map((name, i) => {
  const plan: PlanKey = pick(['free', 'basic', 'basic', 'pro', 'pro', 'pro', 'plus']);
  const status: SubscriptionStatus = i % 6 === 0 ? 'trialing' : i % 11 === 0 ? 'past_due' : i % 13 === 0 ? 'canceled' : plan === 'free' ? 'free' : 'active';
  const cs: ConnectionStatus[] = ['connected', 'connected', 'connected', 'needs_login', 'none', 'challenge'];
  const connections: Partial<Record<ChannelKey, ConnectionStatus>> = { naver: pick(cs), ig: plan === 'free' ? 'none' : pick(cs), th: plan === 'free' ? 'none' : pick(['connected', 'none']) };
  const stores = plan === 'plus' ? 3 + (i % 3) : plan === 'pro' ? 1 + (i % 3) : 1;
  return {
    id: `o${i + 1}`,
    name,
    email: `owner${i + 1}@example.com`,
    phone: `010-${String(2000 + i * 37).slice(0, 4)}-${String(1000 + i * 91).slice(0, 4)}`,
    plan,
    status,
    stores,
    connections,
    createdAt: iso(now - (3 + i * 4) * D),
    lastActiveAt: iso(now - Math.round(rnd() * 72) * 3600_000),
    mrr: status === 'active' ? PLANS[plan].monthly : 0,
  };
});

const workers: Worker[] = [
  { id: 'w1', name: 'mac-lite-01', kind: 'browser', online: true, lastSeenAt: iso(now - 40_000), version: '0.3.0', running: 3, concurrency: 4, accounts: 142, disk: { usedGb: 61, totalGb: 256 }, subscription: null, jobs24h: 2140, failed24h: 18 },
  { id: 'w2', name: 'mac-lite-02', kind: 'browser', online: true, lastSeenAt: iso(now - 95_000), version: '0.3.0', running: 4, concurrency: 4, accounts: 131, disk: { usedGb: 58, totalGb: 256 }, subscription: null, jobs24h: 1987, failed24h: 9 },
  { id: 'w3', name: 'mac-lite-03', kind: 'browser', online: false, lastSeenAt: iso(now - 74 * 60_000), version: '0.2.9', running: 0, concurrency: 4, accounts: 0, disk: { usedGb: 12, totalGb: 256 }, subscription: null, jobs24h: 0, failed24h: 0 },
  { id: 'w4', name: 'mac-lite-01-ai', kind: 'ai', online: true, lastSeenAt: iso(now - 8_000), version: '0.3.0', running: 2, concurrency: 2, accounts: 0, disk: null, subscription: { label: 'Max · lite-ai-1', limitedUntil: null, jobs24h: 812 }, jobs24h: 812, failed24h: 3 },
  { id: 'w5', name: 'mac-lite-02-ai', kind: 'ai', online: true, lastSeenAt: iso(now - 12_000), version: '0.3.0', running: 0, concurrency: 2, accounts: 0, disk: null, subscription: { label: 'Max · lite-ai-2', limitedUntil: iso(now + 38 * 60_000), jobs24h: 1190 }, jobs24h: 1190, failed24h: 41 },
];

const KINDS = ['naver.reviews', 'naver.review-reply', 'naver.place-stats', 'naver.login', 'ai.reply-draft', 'ai.review-label', 'ai.post-write', 'ai.weekly-report'];
const ERRS = ['로그인 필요 (세션 만료)', '추가 인증 시간 초과', '네이버 화면이 바뀌어 답글 버튼을 찾지 못함', '구독 사용 한도', 'JSON 응답을 읽지 못함', null];
const jobs: JobRow[] = Array.from({ length: 40 }, (_, i) => {
  const kind = pick(KINDS);
  const state = (i < 6 ? 'failed' : i < 9 ? 'challenge' : i < 15 ? 'queued' : i < 19 ? 'leased' : 'done') as JobRow['state'];
  return {
    id: `j${1000 + i}`,
    kind,
    storeName: `${pick(SHOPS)} ${pick(['본점', '2호점', '역점', ''])}`.trim(),
    workerName: state === 'queued' ? null : kind.startsWith('ai.') ? pick(['mac-lite-01-ai', 'mac-lite-02-ai']) : pick(['mac-lite-01', 'mac-lite-02']),
    state,
    attempts: state === 'failed' ? 3 : 1,
    error: state === 'failed' ? (pick(ERRS) ?? '알 수 없는 오류') : null,
    screenshot: state === 'failed' && kind.startsWith('naver') ? `https://picsum.photos/seed/err${i}/800/500` : null,
    createdAt: iso(now - i * 7 * 60_000),
    finishedAt: state === 'done' || state === 'failed' ? iso(now - i * 7 * 60_000 + 50_000) : null,
  };
});

const payments: Payment[] = owners
  .filter((o) => o.plan !== 'free')
  .flatMap((o, i) => [
    { id: `pay${i}a`, userId: o.id, amount: PLANS[o.plan].monthly, plan: o.plan, status: o.status === 'past_due' ? 'failed' : 'paid', paidAt: iso(now - (i % 28) * D), receiptUrl: null } as Payment,
    { id: `pay${i}b`, userId: o.id, amount: PLANS[o.plan].monthly, plan: o.plan, status: 'paid', paidAt: iso(now - ((i % 28) + 30) * D), receiptUrl: null } as Payment,
  ])
  .sort((a, b) => +new Date(b.paidAt) - +new Date(a.paidAt));

const conns: AdminConnection[] = owners.flatMap((o, i) =>
  (Object.entries(o.connections) as [ChannelKey, ConnectionStatus][])
    .filter(([, s]) => s !== 'none')
    .map(([channel, status]) => {
      const w = channel === 'naver' ? workers[i % 2] : null;
      return {
        id: `${o.id}-${channel}`,
        ownerId: o.id,
        ownerName: o.name,
        storeName: SHOPS[i],
        channel,
        status,
        account: channel === 'naver' ? `${'abcdefgh'[i % 8]}${'xyz'[i % 3]}***` : `@${SHOPS[i].length}store${i}`,
        workerId: w?.id ?? null,
        workerName: w?.name ?? null,
        lastSyncAt: status === 'connected' ? iso(now - (10 + i * 7) * 60_000) : iso(now - (20 + i) * 3600_000),
        error: status === 'needs_login' ? '세션 만료 · 비밀번호 바뀜' : status === 'challenge' ? '사장님 휴대폰 승인 기다림' : null,
      };
    }),
);

const tones: ToneTemplate[] = [
  { id: 'tone1', name: '다정한 사장님', description: '따뜻하고 친근하게', guide: '단골에게 말하듯 따뜻하고 친근하게 쓴다. 손님이 말한 메뉴나 상황을 하나 짚어 고마움을 전하고, 다시 오시라는 말로 마무리한다. 2~4문장.', samples: ['맛있게 드셔 주셔서 정말 감사해요! 다음에 오시면 더 정성껏 준비할게요 :)'], emoji: true, active: true, order: 1 },
  { id: 'tone2', name: '정중한 사장님', description: '깔끔하고 예의 바르게', guide: '존댓말로 정중하고 깔끔하게 쓴다. 과한 감탄사와 이모티콘은 쓰지 않는다. 감사 인사, 손님 말에 대한 답, 재방문 부탁 순서로 2~3문장.', samples: ['소중한 리뷰 남겨 주셔서 감사합니다. 말씀해 주신 부분 잘 새기겠습니다. 다음 방문도 기다리겠습니다.'], emoji: false, active: true, order: 2 },
  { id: 'tone3', name: '밝은 사장님', description: '활기차고 유쾌하게', guide: '밝고 활기차게, 짧은 문장으로 쓴다. 느낌표와 이모티콘을 적당히 쓴다. 2~3문장.', samples: ['와 이렇게 좋은 리뷰라니요! 덕분에 오늘 하루 힘이 나요 😊 또 놀러 오세요!'], emoji: true, active: true, order: 3 },
  { id: 'tone4', name: '차분한 사장님', description: '담백하고 차분하게', guide: '담백하고 차분하게, 꾸밈 없이 쓴다. 이모티콘은 쓰지 않는다. 1~3문장.', samples: ['방문해 주셔서 감사합니다. 늘 같은 맛으로 준비하겠습니다.'], emoji: false, active: true, order: 4 },
];

const posts: PostTemplate[] = [
  {
    id: 'pt1',
    name: '오늘의 메뉴',
    description: '큰 제목 + 아래 매장 이름 띠',
    ratio: '4:5',
    frameUrl: null,
    kinds: ['image', 'video'],
    active: true,
    order: 1,
    slots: [
      { key: 'title', label: '제목', placeholder: '오늘의 메뉴', x: 0.08, y: 0.08, w: 0.84, size: 0.09, color: '#ffffff', align: 'center', weight: 900, background: null, maxLength: 16 },
      { key: 'storeName', label: '매장 이름', placeholder: '매장 이름', x: 0.1, y: 0.88, w: 0.8, size: 0.045, color: '#ffffff', align: 'center', weight: 700, background: '#5b4cf0', maxLength: 20 },
    ],
  },
  {
    id: 'pt2',
    name: '신메뉴 출시',
    description: '왼쪽 위 딱지 + 아래 설명',
    ratio: '1:1',
    frameUrl: null,
    kinds: ['image'],
    active: true,
    order: 2,
    slots: [
      { key: 'badge', label: '딱지', placeholder: 'NEW', x: 0.06, y: 0.06, w: 0.3, size: 0.05, color: '#1d2027', align: 'left', weight: 900, background: '#ffd84d', maxLength: 8 },
      { key: 'menu', label: '메뉴 이름', placeholder: '바질 크림 파스타', x: 0.06, y: 0.78, w: 0.88, size: 0.07, color: '#ffffff', align: 'left', weight: 900, background: null, maxLength: 20 },
      { key: 'storeName', label: '매장 이름', placeholder: '매장 이름', x: 0.06, y: 0.89, w: 0.88, size: 0.035, color: '#ffffff', align: 'left', weight: 400, background: null, maxLength: 20 },
    ],
  },
  {
    id: 'pt3',
    name: '릴스 자막',
    description: '세로 영상 가운데 아래 한 줄',
    ratio: '9:16',
    frameUrl: null,
    kinds: ['video'],
    active: false,
    order: 3,
    slots: [{ key: 'caption', label: '자막', placeholder: '지금 바로 만나 보세요', x: 0.1, y: 0.72, w: 0.8, size: 0.06, color: '#ffffff', align: 'center', weight: 700, background: '#00000099', maxLength: 30 }],
  },
];

const byOrder = <T extends { order: number }>(a: T[]) => [...a].sort((x, y) => x.order - y.order);
const newId = (p: string) => p + Math.random().toString(36).slice(2, 8);

export const demo: AdminApi = {
  async summary() {
    await sleep(200);
    const paying = owners.filter((o) => o.status === 'active').length;
    return {
      owners: 1284,
      stores: 1711,
      paying: 642 + paying,
      trialing: 188,
      mrr: 11_874_300,
      churn30d: 3.4,
      signups: Array.from({ length: 14 }, (_, k) => ({ date: iso(now - (13 - k) * D), count: Math.round(18 + Math.sin(k / 2) * 6 + k * 0.8) })),
      mrrTrend: Array.from({ length: 30 }, (_, k) => ({ date: iso(now - (29 - k) * D), mrr: Math.round(9_200_000 + k * 89_000 + Math.sin(k / 3) * 120_000) })),
      today: { collected: 4812, replied: 1306, posted: 214, aiJobs: 2002, failedJobs: 27 },
      queue: { browser: 37, ai: 12, oldestMin: 6 },
    } satisfies AdminSummary;
  },
  async owners(q) {
    await sleep(200);
    return owners.filter(
      (o) =>
        (!q.q || o.name.includes(q.q) || (o.email ?? '').includes(q.q) || (o.phone ?? '').includes(q.q)) &&
        (!q.plan || q.plan === 'all' || o.plan === q.plan) &&
        (!q.status || q.status === 'all' || o.status === q.status),
    );
  },
  async owner(id) {
    await sleep(250);
    const owner = owners.find((o) => o.id === id)!;
    const i = Number(id.slice(1));
    const stores = Array.from({ length: owner.stores }, (_, k) => ({
      id: `${id}-s${k}`,
      name: `${SHOPS[(i + k) % SHOPS.length]}${k ? ` ${k + 1}호점` : ''}`,
      industry: 'korean' as const,
      address: '서울 마포구 성미산로 161',
      placeId: String(1938274651 + i * 10 + k),
      tone: { samples: [], style: 'friendly' as const, emoji: true, signature: '', bannedWords: [], autoReply: { enabled: false, minRating: 5, at: '21:00' } },
      createdAt: owner.createdAt,
    }));
    const connections = stores.flatMap((s) =>
      (Object.entries(owner.connections) as [ChannelKey, ConnectionStatus][]).map(([channel, status]) => ({
        id: `${s.id}-${channel}`,
        storeId: s.id,
        channel,
        status,
        account: status === 'none' ? null : channel === 'naver' ? 'ab***' : '@store',
        lastSyncAt: status === 'connected' ? iso(now - 30 * 60_000) : null,
        error: status === 'needs_login' ? '세션 만료' : null,
        challenge: null,
      })),
    );
    return { owner, stores, connections, payments: payments.filter((p) => p.userId === id) };
  },
  async workers() {
    await sleep(200);
    return workers;
  },
  async issueWorker(v) {
    await sleep(500);
    const w: Worker = { id: 'w' + (workers.length + 1), name: v.name, kind: v.kind, online: false, lastSeenAt: null, version: '-', running: 0, concurrency: v.kind === 'ai' ? 2 : 4, accounts: 0, disk: null, subscription: null, jobs24h: 0, failed24h: 0 };
    workers.push(w);
    return { worker: w, key: 'lw_' + Array.from({ length: 40 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('') };
  },
  async revokeWorker(id) {
    await sleep(300);
    const i = workers.findIndex((w) => w.id === id);
    if (i >= 0) workers.splice(i, 1);
  },
  async connections(q) {
    await sleep(200);
    const rank: Record<string, number> = { needs_login: 0, error: 0, challenge: 1, connecting: 2, connected: 3 };
    return conns
      .filter((c) => (!q.status || q.status === 'all' || c.status === q.status) && (!q.channel || q.channel === 'all' || c.channel === q.channel))
      .sort((a, b) => rank[a.status] - rank[b.status] || +new Date(a.lastSyncAt ?? 0) - +new Date(b.lastSyncAt ?? 0));
  },
  async moveConnection(id, workerId) {
    await sleep(300);
    const c = conns.find((x) => x.id === id);
    const w = workers.find((x) => x.id === workerId);
    if (c && w) Object.assign(c, { workerId: w.id, workerName: w.name, status: 'needs_login', error: '맥을 옮겨서 다시 로그인 필요' });
  },
  async jobs(q) {
    await sleep(200);
    return jobs.filter((j) => (!q.state || q.state === 'all' || j.state === q.state) && (!q.kind || j.kind.startsWith(q.kind)));
  },
  async retryJob(id) {
    await sleep(300);
    const j = jobs.find((x) => x.id === id);
    if (j) Object.assign(j, { state: 'queued', error: null, attempts: 0, finishedAt: null });
  },
  async aiUsage(days) {
    await sleep(200);
    const kinds = ['ai.reply-draft', 'ai.review-label', 'ai.post-write', 'ai.store-summary', 'ai.weekly-report'];
    return Array.from({ length: days }, (_, k) => kinds.map((kind, n) => ({
      date: iso(now - (days - 1 - k) * D),
      kind,
      jobs: Math.round([620, 180, 210, 90, k % 7 === 0 ? 400 : 0][n] * (0.8 + rnd() * 0.4)),
      inputTokens: Math.round([6200, 9000, 3100, 12000, 15000][n] * [620, 180, 210, 90, 60][n] * (0.8 + rnd() * 0.4)),
      outputTokens: Math.round([3000, 2200, 900, 1500, 2500][n] * [620, 180, 210, 90, 60][n] * (0.8 + rnd() * 0.4)),
      avgSec: [14, 22, 18, 30, 41][n] + Math.round(rnd() * 6),
    }))).flat() satisfies AiUsageRow[];
  },
  async payments(status) {
    await sleep(200);
    return payments.filter((p) => !status || status === 'all' || p.status === status);
  },
  async toneTemplates() {
    await sleep(200);
    return byOrder(tones);
  },
  async saveToneTemplate(id, v) {
    await sleep(300);
    const cur = id ? tones.find((t) => t.id === id) : undefined;
    if (cur) return Object.assign(cur, v);
    const t = { ...v, id: newId('tone') };
    tones.push(t);
    return t;
  },
  async deleteToneTemplate(id) {
    await sleep(200);
    const i = tones.findIndex((t) => t.id === id);
    if (i >= 0) tones.splice(i, 1);
  },
  async postTemplates() {
    await sleep(200);
    return byOrder(posts);
  },
  async savePostTemplate(id, v) {
    await sleep(300);
    const cur = id ? posts.find((t) => t.id === id) : undefined;
    if (cur) return Object.assign(cur, v);
    const t = { ...v, id: newId('pt') };
    posts.push(t);
    return t;
  },
  async deletePostTemplate(id) {
    await sleep(200);
    const i = posts.findIndex((t) => t.id === id);
    if (i >= 0) posts.splice(i, 1);
  },
  async upload(file) {
    await sleep(300);
    // 데모: 서버 없이 이 창에서만 보이는 주소
    return { url: URL.createObjectURL(file), kind: file.type.startsWith('video/') ? 'video' : 'image' };
  },
};
