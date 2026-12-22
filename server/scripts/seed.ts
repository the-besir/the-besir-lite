/**
 * 데모 데이터: 운영자 1, 사장님 1(매장 2), 연결, 리뷰 · 댓글 30개(초안 포함), 게시물, 맥미니 2대, 작업.
 * 실행: pnpm --filter server db:seed  (DATABASE_URL · DATA_ENCRYPTION_KEY 필요)
 * 맥미니 접속 키는 실행할 때 한 번만 출력한다.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

const prisma = new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString: process.env.DATABASE_URL })) });

function enc(plain: string) {
  const key = Buffer.from(process.env.DATA_ENCRYPTION_KEY ?? '', 'base64');
  if (key.length !== 32) throw new Error('DATA_ENCRYPTION_KEY 는 32바이트 base64 여야 한다.');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `enc:v1:${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${body.toString('base64')}`;
}
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const DAY = 86_400_000;
const ago = (d: number, h = 0) => new Date(Date.now() - d * DAY - h * 3600_000);
const J = (v: unknown) => v as Prisma.InputJsonValue;

const TONE = {
  samples: ['찾아 주셔서 감사합니다! 다음에도 따뜻하게 맞을게요.'],
  style: 'friendly',
  emoji: true,
  signature: '- 사장 드림',
  bannedWords: ['공짜'],
  autoReply: { enabled: true, minRating: 4, at: '21:00' },
};

const REVIEWS: [number | null, string, string, string[]][] = [
  [5, '고기가 정말 부드럽고 반찬도 맛있어요. 또 올게요!', 'pos', ['맛', '재방문']],
  [5, '사장님이 너무 친절하세요. 아이랑 왔는데 신경 많이 써 주셨어요.', 'pos', ['친절']],
  [4, '맛은 좋은데 주말엔 대기가 좀 길어요.', 'mix', ['맛', '대기']],
  [2, '음식이 너무 늦게 나왔고 국이 식어 있었어요.', 'neg', ['대기', '맛']],
  [5, '양이 푸짐해서 둘이 배부르게 먹었습니다.', 'pos', ['양']],
  [3, '가격 대비 양이 조금 아쉬워요.', 'mix', ['가격', '양']],
  [5, '깔끔하고 분위기 좋아요. 데이트하기 좋습니다.', 'pos', ['청결', '분위기']],
  [1, '테이블이 끈적거리고 직원분이 불친절했어요.', 'neg', ['청결', '친절']],
  [4, '김치찌개 맛집 인정. 주차가 불편한 게 흠.', 'mix', ['맛', '주차']],
  [5, '포장했는데 꼼꼼하게 싸 주셔서 좋았어요.', 'pos', ['포장']],
  [5, '세 번째 방문인데 늘 같은 맛이라 믿고 와요.', 'pos', ['재방문', '맛']],
  [4, '점심 메뉴 구성이 좋아요.', 'pos', ['메뉴']],
];
const COMMENTS = ['오 여기 어디예요? 가 보고 싶어요', '지난주에 갔는데 진짜 맛있었어요!', '주말에도 영업하나요?', '사진만 봐도 배고파요 ㅠㅠ'];

const DRAFTS = (body: string) => [
  `소중한 리뷰 감사합니다! "${body.slice(0, 12)}…" 말씀 덕분에 힘이 나요. 다음에도 기분 좋게 모실게요.`,
  '찾아 주셔서 감사해요. 남겨 주신 말씀 잘 새겨서 더 좋은 모습으로 맞이하겠습니다.',
  '방문해 주셔서 고맙습니다! 다음에 오시면 더 맛있게 준비해 둘게요.',
];

async function main() {
  // 카카오 로그인 수단(Account)으로 찾고, 없으면 만든다
  const byKakao = async (providerId: string, create: Omit<Prisma.UserCreateInput, 'accounts'>) =>
    (await prisma.account.findUnique({ where: { provider_providerId: { provider: 'kakao', providerId } }, include: { user: true } }))?.user ??
    prisma.user.create({ data: { ...create, accounts: { create: { provider: 'kakao', providerId } } } });
  const operator = await byKakao('demo-operator', { role: 'OPERATOR', name: '운영자', email: 'ops@lite.dev', subscription: { create: {} } });
  const owner = await byKakao('demo-owner', {
    role: 'OWNER',
    name: '김사장',
    email: 'owner@lite.dev',
    phone: '010-1234-5678',
    subscription: { create: { plan: 'plus', status: 'trialing', trialEndsAt: new Date(Date.now() + 10 * DAY) } },
  });
  await prisma.store.deleteMany({ where: { ownerId: owner.id } });

  const browserKey = `lw_${randomBytes(32).toString('base64url')}`;
  const aiKey = `lw_${randomBytes(32).toString('base64url')}`;
  await prisma.worker.deleteMany({ where: { name: { in: ['mac-lite-01', 'mac-lite-01-ai'] } } });
  const mac = await prisma.worker.create({
    data: { name: 'mac-lite-01', kind: 'browser', keyHash: sha256(browserKey), keyPrefix: browserKey.slice(0, 8), version: '0.2.0', concurrency: 4, running: 1, profiles: 2, lastSeenAt: new Date(), disk: J({ usedGb: 120, totalGb: 512 }) },
  });
  const ai = await prisma.worker.create({
    data: { name: 'mac-lite-01-ai', kind: 'ai', keyHash: sha256(aiKey), keyPrefix: aiKey.slice(0, 8), version: '0.2.0', lastSeenAt: new Date(), subscription: J({ label: 'Claude Max (데모)', limitedUntil: null }) },
  });

  const stores = await Promise.all(
    [
      { name: '김사장 한식당 성수점', industry: 'korean', address: '서울 성동구 성수이로 100', placeId: '1234567890' },
      { name: '김사장 카페', industry: 'cafe', address: '서울 성동구 연무장길 20', placeId: '2345678901' },
    ].map((s) => prisma.store.create({ data: { ...s, ownerId: owner.id, tone: J(TONE), summary: J({ praise: ['고기가 부드러움', '친절한 응대'], complaints: ['주말 대기', '음식 나오는 속도'], todo: ['주말 대기 안내 문자 보내기'], updatedAt: new Date().toISOString() }) } })),
  );
  const [main, cafe] = stores;

  const naver = await prisma.connection.create({
    data: { storeId: main.id, channel: 'naver', status: 'connected', account: 'ki****', usernameEnc: enc('kimsajang'), passwordEnc: enc('demo-password'), workerId: mac.id, lastSyncAt: ago(0, 1), nextCollectAt: new Date(Date.now() + 3600_000) },
  });
  const ig = await prisma.connection.create({
    data: {
      storeId: main.id,
      channel: 'ig',
      status: 'connected',
      account: '@kimsajang_seongsu',
      oauthEnc: enc(JSON.stringify({ accessToken: 'IGAA-demo', userId: '17841400000000000', username: 'kimsajang_seongsu', savedAt: new Date().toISOString() })),
      lastSyncAt: ago(0, 2),
    },
  });
  await prisma.connection.create({
    data: { storeId: cafe.id, channel: 'naver', status: 'challenge', account: 'ki****', usernameEnc: enc('kimcafe'), passwordEnc: enc('demo-password'), workerId: mac.id, challenge: J({ type: 'code', image: null, message: '문자로 받은 인증번호를 넣어 주세요.', expiresAt: new Date(Date.now() + 4 * 60_000).toISOString() }) },
  });

  // 리뷰 24개 (두 매장) + 댓글 6개
  let n = 0;
  for (const s of stores)
    for (let k = 0; k < 12; k++) {
      const [rating, body, sent, topics] = REVIEWS[k];
      const replied = k % 4 === 1;
      await prisma.inboxItem.create({
        data: {
          storeId: s.id,
          channel: 'naver',
          externalId: `demo-${s.id}-${k}`,
          author: `손님${++n}`,
          rating,
          body,
          tags: k % 3 === 0 ? ['데이트', '예약 없이 이용'] : [],
          visitCount: (k % 3) + 1,
          writtenAt: ago(k % 10, k),
          aiSentiment: sent,
          aiTopics: topics,
          aiNote: sent === 'neg' || sent === 'mix' ? body.slice(0, 18) : null,
          labeledAt: new Date(),
          drafts: DRAFTS(body),
          draftedAt: new Date(),
          replyStatus: replied ? 'posted' : k === 3 ? 'failed' : 'ready',
          replyBody: replied ? DRAFTS(body)[0] : null,
          replyAt: replied ? ago(k % 10) : null,
          replyError: k === 3 ? '등록 버튼을 찾지 못했어요' : null,
        },
      });
    }
  for (let k = 0; k < 6; k++)
    await prisma.inboxItem.create({
      data: {
        storeId: main.id,
        channel: k % 2 ? 'th' : 'ig',
        kind: 'comment',
        externalId: `demo-c-${k}`,
        author: `@guest_${k}`,
        body: COMMENTS[k % COMMENTS.length],
        writtenAt: ago(0, k * 3),
        postCaption: '오늘의 점심 한상 🍚',
        postUrl: 'https://www.instagram.com/p/demo',
        aiSentiment: k === 2 ? 'neu' : 'pos',
        aiTopics: [],
        labeledAt: new Date(),
        drafts: ['감사합니다! 꼭 들러 주세요 😊', '좋게 봐 주셔서 고마워요!', '언제든 환영이에요!'],
        replyStatus: 'ready',
      },
    });

  // 지표 14일
  for (let d = 13; d >= 0; d--) {
    const date = new Date(new Date(Date.now() + 9 * 3600_000 - d * DAY).toISOString().slice(0, 10) + 'T00:00:00Z');
    await prisma.metricDaily.create({ data: { storeId: main.id, channel: 'naver', date, visitorReviews: 820 + (13 - d) * 2, blogReviews: 140 + (13 - d), rating: 4.5 + (13 - d) * 0.005 } });
    await prisma.metricDaily.create({ data: { storeId: main.id, channel: 'ig', date, followers: 1200 + (13 - d) * 7 } });
  }

  // 게시물
  await prisma.post.create({
    data: {
      storeId: main.id,
      memo: '겨울 한정 갈비탕 출시',
      caption: '추운 날엔 뜨끈한 갈비탕 한 그릇 어떠세요? 겨울 한정으로 준비했어요.',
      hashtags: ['성수맛집', '갈비탕', '겨울메뉴'],
      channels: ['ig', 'th'],
      status: 'done',
      publishedAt: ago(2),
      stats: J({ likes: 84, comments: 6, reach: 1320 }),
      media: { create: [{ url: 'https://picsum.photos/seed/lite1/1080/1080.jpg', kind: 'image', order: 0 }] },
      targets: {
        create: [
          { channel: 'ig', caption: '추운 날엔…', status: 'done', url: 'https://www.instagram.com/p/demo', doneAt: ago(2) },
          { channel: 'th', caption: '추운 날엔…', status: 'done', url: 'https://www.threads.net/@demo/post/demo', doneAt: ago(2) },
        ],
      },
    },
  });
  await prisma.post.create({
    data: {
      storeId: main.id,
      memo: '연말 단체 예약 받아요',
      caption: '연말 모임 준비하세요? 단체석 예약 받고 있어요.',
      hashtags: ['성수단체석', '연말모임'],
      channels: ['ig'],
      status: 'scheduled',
      scheduledAt: new Date(Date.now() + DAY),
      media: { create: [{ url: 'https://picsum.photos/seed/lite2/1080/1080.jpg', kind: 'image', order: 0 }] },
      targets: { create: [{ channel: 'ig', caption: '연말 모임 준비하세요?' }] },
    },
  });

  // 작업 (대기 · 완료 · 실패)
  await prisma.job.createMany({
    data: [
      { kind: 'naver.reviews', queue: 'browser', params: J({ since: null }), state: 'queued', priority: 3, connectionId: naver.id, storeId: main.id },
      { kind: 'naver.review-reply', queue: 'browser', params: J({ itemId: 'demo' }), state: 'failed', priority: 2, attempts: 1, maxAttempts: 2, connectionId: naver.id, storeId: main.id, workerId: mac.id, error: '등록 버튼을 찾지 못했어요', finishedAt: ago(0, 3) },
      { kind: 'naver.login', queue: 'browser', params: J({}), state: 'done', priority: 1, attempts: 1, connectionId: naver.id, storeId: main.id, workerId: mac.id, finishedAt: ago(1) },
      { kind: 'ai.reply-draft', queue: 'ai', params: J({ storeId: main.id, itemIds: [] }), state: 'done', priority: 2, attempts: 1, storeId: main.id, workerId: ai.id, finishedAt: ago(0, 5) },
      { kind: 'ai.store-summary', queue: 'ai', params: J({ storeId: cafe.id }), state: 'queued', priority: 4, storeId: cafe.id },
    ],
  });
  await prisma.aiUsage.createMany({
    data: [
      { kind: 'ai.reply-draft', executor: 'local', workerId: ai.id, ownerId: owner.id, storeId: main.id, units: 10, inputTokens: 6000, outputTokens: 3000, ms: 41000 },
      { kind: 'ai.review-label', executor: 'local', workerId: ai.id, ownerId: owner.id, storeId: main.id, units: 0, inputTokens: 9000, outputTokens: 2000, ms: 30000 },
      { kind: 'ai.post-write', executor: 'local', workerId: ai.id, ownerId: owner.id, storeId: main.id, units: 1, inputTokens: 3000, outputTokens: 900, ms: 25000 },
    ],
  });
  void ig;

  console.log('데모 데이터를 넣었어요.');
  console.log(`  운영자 ${operator.email} · 사장님 ${owner.email} (AUTH_DEV=on 이면 /auth/dev-login)`);
  console.log(`  맥미니 접속 키 (한 번만 보여 줌)\n    mac-lite-01    ${browserKey}\n    mac-lite-01-ai ${aiKey}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
