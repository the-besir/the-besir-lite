import { MetaPurge, splitPost } from './meta-purge.service';

/** 인스타 · 스레드 데이터 지우기 (탈퇴 · 끊기 · Meta 데이터 삭제 요청이 같은 범위로 지운다) */
interface Row {
  id: string;
  storeId: string;
}
interface Comment extends Row {
  channel: string;
  writtenAt: Date;
}
interface PostRow extends Row {
  channels: string[];
  publishedAt: Date | null;
  createdAt: Date;
  stats: unknown;
}

const inChs = (v: string, w?: { in?: string[] } | string) =>
  w == null ? true : typeof w === 'string' ? v === w : !!w.in?.includes(v);

function fake() {
  const db = {
    inbox: [] as Comment[],
    posts: [] as PostRow[],
    targets: [] as { id: string; postId: string; channel: string }[],
    media: [] as { postId: string; url: string; sourceUrl: string | null; overlayUrl: string | null }[],
    metrics: [] as { storeId: string; channel: string }[],
    reports: [] as { storeId: string; week: string }[],
    files: ['https://s3/a.jpg', 'https://s3/b.jpg', 'https://s3/shared.jpg'],
  };
  const removeWhere = <T>(arr: T[], f: (x: T) => boolean) => {
    const keep = arr.filter((x) => !f(x));
    const n = arr.length - keep.length;
    arr.splice(0, arr.length, ...keep);
    return { count: n };
  };
  const prisma = {
    inboxItem: {
      findMany: ({ where }: { where: { storeId: string; channel: { in: string[] } } }) =>
        Promise.resolve(db.inbox.filter((x) => x.storeId === where.storeId && inChs(x.channel, where.channel))),
      deleteMany: ({ where }: { where: { storeId: string; channel: { in: string[] } } }) =>
        Promise.resolve(removeWhere(db.inbox, (x) => x.storeId === where.storeId && inChs(x.channel, where.channel))),
    },
    post: {
      findMany: ({ where }: { where: { storeId: string; channels: { hasSome: string[] } } }) =>
        Promise.resolve(
          db.posts.filter(
            (p) => p.storeId === where.storeId && p.channels.some((c) => where.channels.hasSome.includes(c)),
          ),
        ),
      update: ({ where, data }: { where: { id: string }; data: { channels: string[]; stats: unknown } }) => {
        const p = db.posts.find((x) => x.id === where.id)!;
        p.channels = data.channels;
        p.stats = null;
        return Promise.resolve(p);
      },
      deleteMany: ({ where }: { where: { id: { in: string[] } } }) => {
        db.targets = db.targets.filter((t) => !where.id.in.includes(t.postId));
        db.media = db.media.filter((m) => !where.id.in.includes(m.postId));
        return Promise.resolve(removeWhere(db.posts, (p) => where.id.in.includes(p.id)));
      },
    },
    postTarget: {
      deleteMany: ({ where }: { where: { postId: string; channel: { in: string[] } } }) =>
        Promise.resolve(removeWhere(db.targets, (t) => t.postId === where.postId && inChs(t.channel, where.channel))),
      count: ({ where }: { where: { postId: { in: string[] } } }) =>
        Promise.resolve(db.targets.filter((t) => where.postId.in.includes(t.postId)).length),
    },
    postMedia: {
      findMany: ({ where }: { where: { postId: { in: string[] } } }) =>
        Promise.resolve(db.media.filter((m) => where.postId.in.includes(m.postId))),
      count: ({ where }: { where: { OR: { url?: string; sourceUrl?: string; overlayUrl?: string }[] } }) => {
        const u = where.OR[0].url;
        return Promise.resolve(db.media.filter((m) => m.url === u || m.sourceUrl === u || m.overlayUrl === u).length);
      },
    },
    metricDaily: {
      deleteMany: ({ where }: { where: { storeId: string; channel: { in: string[] } } }) =>
        Promise.resolve(removeWhere(db.metrics, (x) => x.storeId === where.storeId && inChs(x.channel, where.channel))),
    },
    report: {
      deleteMany: ({ where }: { where: { storeId: string; week: { in: string[] } } }) =>
        Promise.resolve(removeWhere(db.reports, (x) => x.storeId === where.storeId && where.week.in.includes(x.week))),
    },
    file: {
      deleteMany: ({ where }: { where: { url: string } }) =>
        Promise.resolve(removeWhere(db.files, (x) => x === where.url)),
    },
  };
  const removed: string[] = [];
  const storage = { remove: (url: string) => (removed.push(url), Promise.resolve()) };
  return { db, svc: new MetaPurge(prisma as never, storage as never), removed };
}

/** 2026-12-14(월) 주 · 2026-12-21(월) 주 · 2026-12-28(월) 주 */
const W1 = new Date('2026-12-15T03:00:00Z');
const W2 = new Date('2026-12-22T03:00:00Z');
const W3 = new Date('2026-12-29T03:00:00Z');

function seed(db: ReturnType<typeof fake>['db']) {
  db.inbox.push(
    { id: 'c1', storeId: 's1', channel: 'ig', writtenAt: W1 },
    { id: 'c2', storeId: 's1', channel: 'th', writtenAt: W2 },
    { id: 'c3', storeId: 's1', channel: 'naver', writtenAt: W3 },
    { id: 'c4', storeId: 's1', channel: 'baemin', writtenAt: W3 },
    { id: 'c5', storeId: 's2', channel: 'ig', writtenAt: W1 },
  );
  db.posts.push(
    { id: 'p-ig', storeId: 's1', channels: ['ig', 'reel'], publishedAt: W1, createdAt: W1, stats: { likes: 3 } },
    { id: 'p-th', storeId: 's1', channels: ['th'], publishedAt: null, createdAt: W2, stats: null },
    { id: 'p-both', storeId: 's1', channels: ['ig', 'th'], publishedAt: W2, createdAt: W2, stats: { likes: 1 } },
  );
  db.targets.push(
    { id: 't1', postId: 'p-ig', channel: 'ig' },
    { id: 't2', postId: 'p-ig', channel: 'reel' },
    { id: 't3', postId: 'p-th', channel: 'th' },
    { id: 't4', postId: 'p-both', channel: 'ig' },
    { id: 't5', postId: 'p-both', channel: 'th' },
  );
  db.media.push(
    { postId: 'p-ig', url: 'https://s3/a.jpg', sourceUrl: null, overlayUrl: null },
    { postId: 'p-th', url: 'https://s3/shared.jpg', sourceUrl: null, overlayUrl: null },
    { postId: 'p-both', url: 'https://s3/shared.jpg', sourceUrl: 'https://s3/b.jpg', overlayUrl: null },
  );
  db.metrics.push(
    { storeId: 's1', channel: 'ig' },
    { storeId: 's1', channel: 'th' },
    { storeId: 's1', channel: 'naver' },
  );
  db.reports.push(
    { storeId: 's1', week: '2026-12-14' },
    { storeId: 's1', week: '2026-12-21' },
    { storeId: 's1', week: '2026-12-28' },
  );
}

describe('splitPost', () => {
  it('남는 채널이 없으면 통째로 지우고, 있으면 그 채널만 뺀다', () => {
    expect(splitPost(['ig', 'reel', 'story'], ['ig', 'reel', 'story'])).toEqual({ remove: true });
    expect(splitPost(['ig', 'th'], ['th'])).toEqual({ remove: false, keep: ['ig'] });
  });
});

describe('MetaPurge', () => {
  it('탈퇴(인스타 · 스레드 둘 다): 모든 매장의 인스타 · 스레드 데이터를 지우고 네이버 · 배달앱은 남긴다', async () => {
    const { db, svc, removed } = fake();
    seed(db);
    const r = await svc.purge(['s1', 's2'], ['ig', 'th']);
    expect(db.inbox.map((x) => x.id)).toEqual(['c3', 'c4']);
    expect(db.posts).toEqual([]);
    expect(db.targets).toEqual([]);
    expect(db.media).toEqual([]);
    expect(db.metrics).toEqual([{ storeId: 's1', channel: 'naver' }]);
    // 인스타 · 스레드 댓글 · 게시물이 있던 두 주만 지운다 (네이버 리뷰만 있는 주는 남김)
    expect(db.reports.map((x) => x.week)).toEqual(['2026-12-28']);
    expect(removed.sort()).toEqual(['https://s3/a.jpg', 'https://s3/b.jpg', 'https://s3/shared.jpg']);
    expect(db.files).toEqual([]);
    expect(r).toEqual({ comments: 3, posts: 3, postTargets: 5, metrics: 2, reports: 2, files: 3 });
  });

  it('스레드만 끊기: 스레드 댓글 · 게시물 · 지표만 지우고, 둘 다 올린 게시물은 인스타 쪽을 남긴다', async () => {
    const { db, svc, removed } = fake();
    seed(db);
    await svc.purge(['s1'], ['th']);
    expect(db.inbox.map((x) => x.id)).toEqual(['c1', 'c3', 'c4', 'c5']);
    expect(db.posts.map((p) => [p.id, p.channels, p.stats])).toEqual([
      ['p-ig', ['ig', 'reel'], { likes: 3 }],
      ['p-both', ['ig'], null],
    ]);
    expect(db.targets.map((t) => t.id)).toEqual(['t1', 't2', 't4']);
    expect(db.metrics.map((m) => m.channel)).toEqual(['ig', 'naver']);
    expect(db.reports.map((x) => x.week)).toEqual(['2026-12-14', '2026-12-28']);
    // 남은 게시물(p-both)이 같이 쓰는 파일은 지우지 않는다
    expect(removed).toEqual([]);
  });

  it('인스타만 끊기: 피드 · 릴스 · 스토리 모두 인스타로 본다', async () => {
    const { db, svc, removed } = fake();
    seed(db);
    await svc.purge(['s1'], ['ig']);
    expect(db.posts.map((p) => [p.id, p.channels])).toEqual([
      ['p-th', ['th']],
      ['p-both', ['th']],
    ]);
    expect(removed).toEqual(['https://s3/a.jpg']);
    expect(db.inbox.filter((x) => x.storeId === 's2').length).toBe(1);
  });

  it('매장 · 채널이 없으면 아무것도 안 한다', async () => {
    const { svc } = fake();
    expect(await svc.purge([], ['ig'])).toEqual({
      comments: 0,
      posts: 0,
      postTargets: 0,
      metrics: 0,
      reports: 0,
      files: 0,
    });
  });
});
