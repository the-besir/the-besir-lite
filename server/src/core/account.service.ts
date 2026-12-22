import { BadRequestException, Injectable } from '@nestjs/common';
import type { AgeRange, Gender, LoginProvider, Me, ProfileInput, Subscription as SubView } from '@lite/shared';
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
      subscription: await this.subscriptionView(u.id),
    };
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
