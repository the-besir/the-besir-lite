import { BadRequestException, Injectable } from '@nestjs/common';
import { PLANS, REQUIRED_CONSENTS, type AgeRange, type Gender, type LoginProvider, type Me, type PlanMeta, type ProfileInput, type SetupChannel, type SetupState, type Subscription as SubView } from '@lite/shared';
import { phoneOf } from '../auth/oauth-providers';
import type { Subscription } from '@prisma/client';
import { effectivePlan } from '../billing/limits';
import { kstMonthStart } from '../common/kst';
import { PrismaService } from '../prisma/prisma.service';

export const REPLY_KINDS = ['ai.reply-draft', 'ai.reply-redo'];
export const POST_KINDS = ['ai.post-write'];

/** 사장님 구독 · 사용량 · 요금제 (여러 모듈이 같이 쓴다) */
@Injectable()
export class AccountService {
  constructor(private readonly prisma: PrismaService) {}

  async sub(userId: string): Promise<Subscription> {
    return this.prisma.subscription.upsert({
      where: { userId },
      create: { userId, plan: 'free', status: 'free' },
      update: {},
    });
  }

  async plan(userId: string) {
    return effectivePlan(await this.sub(userId));
  }

  /**
   * 채널 연결 · 매장 만들기에 쓰는 요금제. 튜토리얼(카드 → 네이버 → 인스타 → 스레드)은 결제 전에 하므로,
   * 결제 전이라도 카드를 등록했으면 구독 요금제 기준으로 연결을 허락한다. 카드도 없으면 free (연결 막힘)
   */
  async setupPlan(userId: string): Promise<PlanMeta> {
    const p = await this.plan(userId);
    if (p.key !== 'free') return p;
    return (await this.hasCard(userId)) ? PLANS.plus : p;
  }

  async hasCard(userId: string) {
    const bm = await this.prisma.billingMethod.findUnique({ where: { userId }, select: { methodKeyEnc: true, last4: true } });
    return !!(bm?.methodKeyEnc || bm?.last4);
  }

  /** 심사 계정의 매장인지 (답글 · 게시를 바깥에 보내지 않는다, auth/review-demo.ts) */
  async isReviewStore(storeId: string) {
    const s = await this.prisma.store.findUnique({ where: { id: storeId }, select: { owner: { select: { email: true } } } });
    return isReviewEmail(s?.owner?.email);
  }

  /** 처음 시작 튜토리얼 상태. 운영자 · 심사 계정은 건너뛴다 */
  async setup(u: { id: string; role: string; email: string | null }): Promise<SetupState> {
    if (u.role !== 'OWNER' || isReviewEmail(u.email) || isMetaReviewEmail(u.email)) return { card: true, naver: 'connected', ig: 'connected', th: 'connected', done: true };
    const [card, conns] = await Promise.all([
      this.hasCard(u.id),
      this.prisma.connection.findMany({ where: { store: { ownerId: u.id, deletedAt: null }, channel: { in: ['naver', 'ig', 'th'] } }, select: { channel: true, status: true } }),
    ]);
    const best = (ch: string): SetupChannel => {
      const st = conns.filter((c) => c.channel === ch).map((c) => c.status as string);
      if (st.includes('connected')) return 'connected';
      if (st.includes('challenge') || st.includes('needs_login') || st.includes('error')) return 'action';
      if (st.includes('connecting')) return 'connecting';
      return 'none';
    };
    const s = { card, naver: best('naver'), ig: best('ig'), th: best('th') };
    return { ...s, done: s.card && s.naver === 'connected' && s.ig === 'connected' && s.th === 'connected' };
  }

  /** 매장 주인의 요금제 */
  async planOfStore(storeId: string) {
    const s = await this.prisma.store.findUnique({ where: { id: storeId }, select: { ownerId: true } });
    return s ? this.plan(s.ownerId) : effectivePlan(null);
  }

  /** 이번 달 사용량 (AiUsage.units 합) */
  async usage(userId: string) {
    const since = kstMonthStart();
    const sum = async (kinds: string[]) =>
      (
        await this.prisma.aiUsage.aggregate({
          where: { ownerId: userId, kind: { in: kinds }, createdAt: { gte: since } },
          _sum: { units: true },
        })
      )._sum.units ?? 0;
    const [aiReplies, aiPosts, stores] = await Promise.all([
      sum(REPLY_KINDS),
      sum(POST_KINDS),
      this.prisma.store.count({ where: { ownerId: userId, deletedAt: null } }),
    ]);
    return { aiReplies, aiPosts, stores };
  }

  async subscriptionView(userId: string): Promise<SubView> {
    const [s, usage, bm] = await Promise.all([
      this.sub(userId),
      this.usage(userId),
      this.prisma.billingMethod.findUnique({ where: { userId } }),
    ]);
    const eff = effectivePlan(s);
    // 체험이 끝났는데 루틴이 아직 안 돌았으면 화면에는 결제 전으로
    const expiredTrial = s.status === 'trialing' && eff.key === 'free';
    return {
      plan: expiredTrial ? 'free' : (eff.key),
      status: expiredTrial ? 'free' : s.status,
      cycle: s.cycle === 'yearly' ? 'yearly' : 'monthly',
      trialEndsAt: s.trialEndsAt?.toISOString() ?? null,
      currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      usage,
      card: bm?.last4 ? { brand: bm.brand ?? '카드', last4: bm.last4 } : null,
    };
  }

  async me(userId: string): Promise<Me> {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { accounts: { select: { provider: true } } } });
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      avatarUrl: u.avatarUrl,
      phone: u.phone,
      gender: (u.gender as Gender | null) ?? null,
      ageRange: (u.ageRange as AgeRange | null) ?? null,
      logins: [...new Set(u.accounts.map((a) => a.provider))].filter((p): p is LoginProvider => p === 'kakao' || p === 'naver' || p === 'apple'),
      profileComplete: profileComplete({ ...u, providers: u.accounts.map((a) => a.provider) }),
      termsAgreed: await this.termsAgreed(u),
      subscription: await this.subscriptionView(u.id),
      setup: await this.setup(u),
    };
  }

  /** 필수 약관에 모두 동의했는지. 운영자 · 심사 계정은 묻지 않는다 */
  async termsAgreed(u: { id: string; role: string; email: string | null }) {
    if (u.role !== 'OWNER' || isReviewEmail(u.email) || isMetaReviewEmail(u.email)) return true;
    const n = await this.prisma.consent.count({ where: { userId: u.id, agreed: true, kind: { in: REQUIRED_CONSENTS } } });
    return n >= REQUIRED_CONSENTS.length;
  }

  /** 가입 정보 (이름 · 성별 · 연령대 · 연락처) 저장 */
  async updateProfile(userId: string, d: ProfileInput): Promise<Me> {
    const name = d.name.trim();
    const phone = phoneOf(d.phone);
    if (!name) throw new BadRequestException('이름을 적어 주세요.');
    if (!phone || !/^01\d-\d{3,4}-\d{4}$/.test(phone)) throw new BadRequestException('휴대폰 번호를 확인해 주세요.');
    const cur = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { phone: true, phoneVerified: true } });
    // 직접 적은 번호는 확인 안 된 번호 (계정 합치기에 안 씀). 카카오 · 네이버가 준 번호를 그대로 두면 확인 상태 유지
    const phoneVerified = cur.phone === phone && cur.phoneVerified;
    await this.prisma.user.update({ where: { id: userId }, data: { name: name.slice(0, 40), gender: d.gender, ageRange: d.ageRange, phone, phoneVerified } });
    return this.me(userId);
  }
}

/** 심사용 아이디 로그인 계정 (review-login.ts 의 reviewEmail) */
/**
 * Meta 앱 검수 심사자 계정의 이메일 도메인 (auth/review-login.ts). 시험 계정(@review.the-besir.com)과 달리
 * 인스타 · 스레드를 실제로 연결하고 답글 · 게시물도 바깥에 나간다. 처음 시작 튜토리얼만 건너뛴다.
 */
export const META_REVIEW_DOMAIN = '@meta-review.the-besir.com';
export const isMetaReviewEmail = (email: string | null | undefined) => !!email?.toLowerCase().endsWith(META_REVIEW_DOMAIN);

export const isReviewEmail = (email: string | null | undefined) => !!email?.toLowerCase().endsWith('@review.the-besir.com');

/**
 * 가입 정보가 다 찼는지. 운영자는 없어도 된다.
 * 카카오로만 가입한 사장님은 비즈 앱 전환(사업자등록) 전이라 카카오가 닉네임만 주므로 이름만 본다.
 * 비즈 앱 · 카카오싱크가 되면 KAKAO_FULL_PROFILE=on 으로 네이버와 같이 4개 모두 필수 (다음 로그인 때 카카오가 빈 값을 채운다)
 */
export function profileComplete(
  u: { role: string; name: string; gender: string | null; ageRange: string | null; phone: string | null; providers?: string[] },
  kakaoFull = process.env.KAKAO_FULL_PROFILE === 'on',
) {
  if (u.role !== 'OWNER') return true;
  const named = !!(u.name?.trim() && u.name !== '사장님');
  const p = u.providers ?? [];
  const kakaoOnly = p.includes('kakao') && !p.includes('naver') && !p.includes('apple');
  if (kakaoOnly && !kakaoFull) return named;
  return !!(named && u.gender && u.ageRange && u.phone);
}
