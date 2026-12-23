import { AccountService, isReviewEmail } from './account.service';

/** 처음 시작 튜토리얼 상태 (카드 → 네이버 → 인스타 → 스레드) */
function svc(card: boolean, conns: { channel: string; status: string }[]) {
  const prisma = {
    billingMethod: { findUnique: jest.fn().mockResolvedValue(card ? { methodKeyEnc: 'enc', last4: '1234' } : null) },
    connection: { findMany: jest.fn().mockResolvedValue(conns) },
  };
  return new AccountService(prisma as never);
}
const owner = { id: 'u1', role: 'OWNER', email: 'a@example.com' };

describe('setup', () => {
  it('아무것도 안 했으면 모두 none, done false', async () => {
    expect(await svc(false, []).setup(owner)).toEqual({ card: false, naver: 'none', ig: 'none', th: 'none', done: false });
  });
  it('매장 여러 곳 중 하나라도 연결이면 connected, 인증 필요는 action, 로그인 중은 connecting', async () => {
    const s = await svc(true, [
      { channel: 'naver', status: 'challenge' },
      { channel: 'naver', status: 'connected' },
      { channel: 'ig', status: 'needs_login' },
      { channel: 'th', status: 'connecting' },
    ]).setup(owner);
    expect(s).toEqual({ card: true, naver: 'connected', ig: 'action', th: 'connecting', done: false });
  });
  it('카드 + 세 채널 모두 연결이면 done', async () => {
    const s = await svc(true, ['naver', 'ig', 'th'].map((channel) => ({ channel, status: 'connected' }))).setup(owner);
    expect(s.done).toBe(true);
  });
  it('카드가 없으면 채널이 다 연결돼도 done 아님', async () => {
    const s = await svc(false, ['naver', 'ig', 'th'].map((channel) => ({ channel, status: 'connected' }))).setup(owner);
    expect(s.done).toBe(false);
  });
  it('운영자 · 심사 계정은 건너뛴다', async () => {
    expect((await svc(false, []).setup({ ...owner, role: 'OPERATOR' })).done).toBe(true);
    expect((await svc(false, []).setup({ ...owner, email: 'toss-review@review.the-besir.com' })).done).toBe(true);
    // Meta 심사자는 튜토리얼만 건너뛰고, 시험 계정 취급(가짜 답글 · 게시)은 받지 않는다
    expect((await svc(false, []).setup({ ...owner, email: 'meta-review@meta-review.the-besir.com' })).done).toBe(true);
    expect(isReviewEmail('meta-review@meta-review.the-besir.com')).toBe(false);
  });
});

describe('setupPlan', () => {
  const withSub = (card: boolean) => {
    const prisma = {
      subscription: { upsert: jest.fn().mockResolvedValue({ plan: 'free', status: 'free', trialEndsAt: null }) },
      billingMethod: { findUnique: jest.fn().mockResolvedValue(card ? { methodKeyEnc: 'enc', last4: '1234' } : null) },
    };
    return new AccountService(prisma as never);
  };
  it('결제 전이라도 카드를 등록했으면 연결을 허락하는 요금제(plus), 카드도 없으면 free', async () => {
    expect((await withSub(true).setupPlan('u1')).key).toBe('plus');
    expect((await withSub(false).setupPlan('u1')).key).toBe('free');
  });
});
