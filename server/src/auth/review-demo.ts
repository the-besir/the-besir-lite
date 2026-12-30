import type { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';

/**
 * 앱스토어 · 플레이 심사 계정의 시험 데이터.
 * 심사 계정 매장은 실제 네이버 · 인스타 · 스레드와 연결하지 않는다:
 * - 연결은 '연결됨'으로 보이지만 계정 정보가 없고, 다음 수집 시각을 먼 미래로 둬서 수집 루틴이 건드리지 않는다
 * - 답글 등록 · 게시물 올리기는 바깥에 보내지 않고 바로 '등록됨'으로 바꾼다 (inbox.service · posts.service 의 isReviewStore)
 */

export const REVIEW_NEVER = new Date('2100-01-01T00:00:00Z');

const REVIEWS: [number, string, 'pos' | 'mix' | 'neg', string[]][] = [
  [5, '고기가 정말 부드럽고 반찬도 맛있어요. 또 올게요!', 'pos', ['맛', '재방문']],
  [5, '사장님이 너무 친절하세요. 아이랑 왔는데 신경 많이 써 주셨어요.', 'pos', ['친절']],
  [4, '맛은 좋은데 주말엔 대기가 좀 길어요.', 'mix', ['맛', '대기']],
  [2, '음식이 너무 늦게 나왔고 국이 식어 있었어요.', 'neg', ['대기', '맛']],
  [5, '양이 푸짐해서 둘이 배부르게 먹었습니다.', 'pos', ['양']],
  [3, '가격 대비 양이 조금 아쉬워요.', 'mix', ['가격', '양']],
  [5, '깔끔하고 분위기 좋아요. 데이트하기 좋습니다.', 'pos', ['청결', '분위기']],
  [4, '김치찌개 맛집 인정. 주차가 불편한 게 흠.', 'mix', ['맛', '주차']],
  [5, '포장했는데 꼼꼼하게 싸 주셔서 좋았어요.', 'pos', ['포장']],
  [5, '세 번째 방문인데 늘 같은 맛이라 믿고 와요.', 'pos', ['재방문', '맛']],
];
const COMMENTS = ['오 여기 어디예요? 가 보고 싶어요', '지난주에 갔는데 진짜 맛있었어요!', '주말에도 영업하나요?', '사진만 봐도 배고파요 ㅠㅠ'];
const DRAFTS = (body: string) => [
  `소중한 리뷰 감사합니다! "${body.slice(0, 12)}…" 말씀 덕분에 힘이 나요. 다음에도 기분 좋게 모실게요.`,
  '찾아 주셔서 감사해요. 남겨 주신 말씀 잘 새겨서 더 좋은 모습으로 맞이하겠습니다.',
  '방문해 주셔서 고맙습니다! 다음에 오시면 더 맛있게 준비해 둘게요.',
];
const NEG_DRAFTS = [
  '불편을 드려 정말 죄송합니다. 말씀해 주신 부분 바로 살펴보고 고치겠습니다. 다음에 꼭 더 나은 모습 보여 드릴게요.',
  '기다리시게 해서 죄송해요. 주방과 이야기해서 음식이 늦지 않게 챙기겠습니다.',
  '좋지 않은 경험을 드려 죄송합니다. 다시 오시면 꼭 만족하실 수 있게 준비하겠습니다.',
];

const ago = (d: number, h = 0) => new Date(Date.now() - d * 86_400_000 - h * 3_600_000);

/** 심사 계정 매장에 시험 데이터를 채운다. 이미 리뷰 · 댓글이 있으면 그대로 둔다 */
export async function fillReviewDemo(prisma: PrismaService, storeId: string) {
  if (await prisma.inboxItem.count({ where: { storeId } })) return false;
  // 자동 답글은 끈다 (켜 두면 10분마다 좋은 리뷰가 다 '답글 완료'로 바뀌어 심사관이 볼 게 줄어든다)
  const st = await prisma.store.findUnique({ where: { id: storeId }, select: { tone: true } });
  const tone = (st?.tone ?? {}) as Record<string, unknown>;
  await prisma.store.update({
    where: { id: storeId },
    data: { name: '심사용 매장 (한식당)', tone: J({ ...tone, autoReply: { ...((tone.autoReply as object) ?? {}), enabled: false }, autoReplies: undefined }) },
  });

  for (const [channel, account] of [
    ['naver', '심사용 플레이스'],
    ['ig', '@thebesir_review'],
    ['th', '@thebesir_review'],
  ] as const)
    await prisma.connection.upsert({
      where: { storeId_channel: { storeId, channel } },
      create: { storeId, channel, status: 'connected', account, nextCollectAt: REVIEW_NEVER, lastSyncAt: new Date() },
      update: { status: 'connected', account, nextCollectAt: REVIEW_NEVER },
    });

  for (let k = 0; k < REVIEWS.length; k++) {
    const [rating, body, sent, topics] = REVIEWS[k];
    const replied = k % 4 === 1;
    await prisma.inboxItem.create({
      data: {
        storeId,
        channel: 'naver',
        externalId: `review-demo-${k}`,
        author: `손님${k + 1}`,
        rating,
        body,
        tags: k % 3 === 0 ? ['데이트', '예약 없이 이용'] : [],
        visitCount: (k % 3) + 1,
        writtenAt: ago(k % 7, k),
        aiSentiment: sent,
        aiTopics: topics,
        aiNote: sent === 'pos' ? null : body.slice(0, 18),
        labeledAt: new Date(),
        drafts: sent === 'neg' ? NEG_DRAFTS : DRAFTS(body),
        draftedAt: new Date(),
        replyStatus: replied ? 'posted' : 'ready',
        replyBody: replied ? DRAFTS(body)[0] : null,
        replyAt: replied ? ago(k % 7) : null,
      },
    });
  }
  for (let k = 0; k < 6; k++)
    await prisma.inboxItem.create({
      data: {
        storeId,
        channel: k % 2 ? 'th' : 'ig',
        kind: 'comment',
        externalId: `review-demo-c-${k}`,
        author: `@guest_${k + 1}`,
        body: COMMENTS[k % COMMENTS.length],
        writtenAt: ago(0, k * 3 + 1),
        postCaption: '오늘의 점심 한상 🍚',
        aiSentiment: k === 2 ? 'neu' : 'pos',
        aiTopics: [],
        labeledAt: new Date(),
        drafts: ['감사합니다! 꼭 들러 주세요 😊', '좋게 봐 주셔서 고마워요!', '언제든 환영이에요!'],
        draftedAt: new Date(),
        replyStatus: 'ready',
      },
    });

  for (let d = 13; d >= 0; d--) {
    const date = new Date(new Date(Date.now() + 9 * 3_600_000 - d * 86_400_000).toISOString().slice(0, 10) + 'T00:00:00Z');
    await prisma.metricDaily.upsert({
      where: { storeId_channel_date: { storeId, channel: 'naver', date } },
      create: { storeId, channel: 'naver', date, visitorReviews: 320 + (13 - d) * 2, blogReviews: 60 + (13 - d), rating: 4.5 + (13 - d) * 0.005 },
      update: {},
    });
    await prisma.metricDaily.upsert({
      where: { storeId_channel_date: { storeId, channel: 'ig', date } },
      create: { storeId, channel: 'ig', date, followers: 820 + (13 - d) * 5 },
      update: {},
    });
  }

  await prisma.post.create({
    data: {
      storeId,
      memo: '겨울 한정 갈비탕 출시',
      caption: '추운 날엔 뜨끈한 갈비탕 한 그릇 어떠세요? 겨울 한정으로 준비했어요.',
      hashtags: ['한식맛집', '갈비탕', '겨울메뉴'],
      channels: ['ig', 'th'],
      status: 'done',
      publishedAt: ago(2),
      stats: J({ likes: 84, comments: 6, reach: 1320 }),
      media: { create: [{ url: 'https://picsum.photos/seed/lite1/1080/1080.jpg', kind: 'image', order: 0 }] },
      targets: {
        create: [
          { channel: 'ig', caption: '추운 날엔 뜨끈한 갈비탕 한 그릇 어떠세요?', status: 'done', doneAt: ago(2) },
          { channel: 'th', caption: '추운 날엔 뜨끈한 갈비탕 한 그릇 어떠세요?', status: 'done', doneAt: ago(2) },
        ],
      },
    },
  });
  return true;
}
