import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { TRIAL_DAYS, TRIAL_PLAN } from '@lite/shared';
import type { Prisma, Role, User } from '@prisma/client';
import { devAuth } from '../common/env';
import { AccountService } from '../core/account.service';
import { AuditService } from '../core/audit.service';
import { ConnectionOps } from '../core/connection-ops.service';
import { PrismaService } from '../prisma/prisma.service';
import { appleProfile, kakaoProfile, kakaoUnlink, naverProfile, type SocialProfile } from './oauth-providers';
import type { JwtPayload } from './auth.types';
import { googleProfile, operatorAllowed, type GoogleProfile } from './google-login';

const ID_FIELD = { kakao: 'kakaoId', naver: 'naverId', apple: 'appleId' } as const;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly account: AccountService,
    private readonly audit: AuditService,
    private readonly conns: ConnectionOps,
  ) {}

  private token(u: Pick<User, 'id' | 'role'>) {
    const p: JwtPayload = { sub: u.id, role: u.role };
    return this.jwt.sign(p);
  }

  /** 새 사장님: 프로 14일 체험 (카드 없이, 끝나면 무료) */
  private async createOwner(
    d: { name: string; email: string | null; role?: Role } & Partial<
      Pick<User, 'avatarUrl' | 'phone' | 'gender' | 'ageRange' | 'kakaoId' | 'naverId' | 'appleId' | 'googleId'>
    >,
  ) {
    return this.prisma.user.create({
      data: {
        ...d,
        role: d.role ?? 'OWNER',
        subscription: {
          create:
            (d.role ?? 'OWNER') === 'OWNER'
              ? {
                  plan: TRIAL_PLAN,
                  status: 'trialing',
                  trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 86_400_000),
                }
              : { plan: 'free', status: 'free' },
        },
      },
    });
  }

  async oauth(
    provider: string,
    code: string,
    redirectUri: string,
    state?: string,
    apple?: { idToken?: string; user?: string },
  ) {
    if (provider !== 'apple' && !code) throw new BadRequestException('로그인 코드가 없어요.');
    let p: SocialProfile;
    if (provider === 'kakao') p = await kakaoProfile(code, redirectUri);
    else if (provider === 'naver') p = await naverProfile(code, state);
    else if (provider === 'apple')
      p = await appleProfile({ code, idToken: apple?.idToken, user: apple?.user, redirectUri });
    else throw new BadRequestException('지원하지 않는 로그인이에요.');
    const field = ID_FIELD[p.provider];
    let u = await this.prisma.user.findFirst({ where: { [field]: p.id } });
    if (u?.deletedAt) throw new ForbiddenException('탈퇴한 계정이에요. 고객센터로 문의해 주세요.');
    let isNew = false;
    if (u) {
      // 비어 있는 가입 정보만 채운다 (사장님이 고친 값은 덮지 않는다)
      const fill: Prisma.UserUpdateInput = {};
      if (!u.phone && p.phone) fill.phone = p.phone;
      if (!u.gender && p.gender) fill.gender = p.gender;
      if (!u.ageRange && p.ageRange) fill.ageRange = p.ageRange;
      if (!u.email && p.email) fill.email = p.email;
      if (Object.keys(fill).length) u = await this.prisma.user.update({ where: { id: u.id }, data: fill });
    } else {
      u = await this.createOwner({
        name: p.name ?? '사장님',
        email: p.email,
        avatarUrl: p.avatarUrl,
        phone: p.phone,
        gender: p.gender,
        ageRange: p.ageRange,
        [field]: p.id,
      });
      isNew = true;
      await this.audit.log({
        actorId: u.id,
        action: 'user.signup',
        target: 'User',
        targetId: u.id,
        diff: { provider },
      });
    }
    return { token: this.token(u), me: await this.account.me(u.id), isNew };
  }

  /**
   * 운영자 콘솔 구글 로그인. 사장님 계정은 만들지 않는다.
   * - 구글 계정이 이미 운영자로 연결돼 있으면 들어온다
   * - 같은 이메일의 운영자가 있으면 구글 계정을 연결한다
   * - 처음이면 ADMIN_EMAILS · ADMIN_EMAIL_DOMAINS 에 맞을 때만 운영자로 만든다
   * 토큰은 로그인마다 따로라, 여러 기기 · 여러 곳에서 동시에 써도 서로 끊지 않는다.
   */
  async operatorGoogle(code: string, redirectUri: string) {
    if (!code) throw new BadRequestException('로그인 코드가 없어요.');
    return this.operatorFromGoogle(await googleProfile(code, redirectUri));
  }

  /** 확인된 구글 프로필 → 운영자 (시험에서도 쓴다) */
  async operatorFromGoogle(g: GoogleProfile) {
    const deny = () => new ForbiddenException('운영자로 등록되지 않은 계정이에요. 관리자에게 등록을 요청해 주세요.');
    let u = await this.prisma.user.findFirst({ where: { googleId: g.id } });
    if (u && (u.deletedAt || u.role !== 'OPERATOR')) throw deny();
    if (!u) {
      const byEmail = await this.prisma.user.findFirst({
        where: { role: 'OPERATOR', deletedAt: null, googleId: null, email: { equals: g.email, mode: 'insensitive' } },
      });
      if (byEmail) u = await this.prisma.user.update({ where: { id: byEmail.id }, data: { googleId: g.id, avatarUrl: byEmail.avatarUrl ?? g.avatarUrl } });
      else if (operatorAllowed(g)) {
        u = await this.createOwner({ role: 'OPERATOR', name: g.name ?? g.email.split('@')[0], email: g.email, avatarUrl: g.avatarUrl, googleId: g.id });
        await this.audit.log({ actorId: u.id, action: 'operator.signup', target: 'User', targetId: u.id, diff: { email: g.email } });
      } else throw deny();
    }
    await this.audit.log({ actorId: u.id, action: 'operator.login', target: 'User', targetId: u.id });
    return { token: this.token(u), me: await this.account.me(u.id) };
  }

  /** 개발용 로그인 (AUTH_DEV=on) */
  async devLogin(email: string, name?: string, role?: Role) {
    if (!devAuth()) throw new ForbiddenException('개발용 로그인이 꺼져 있어요.');
    let u = await this.prisma.user.findFirst({ where: { email, deletedAt: null } });
    if (!u) u = await this.createOwner({ email, name: name ?? email.split('@')[0], role: role ?? 'OWNER' });
    else if (role && u.role !== role) u = await this.prisma.user.update({ where: { id: u.id }, data: { role } });
    return { token: this.token(u), me: await this.account.me(u.id) };
  }

  /** 탈퇴: 연결 · 비번 · 세션 삭제, 맥 프로필 삭제 작업, 구독 해지, 개인정보 지움 */
  async deleteMe(userId: string) {
    const stores = await this.prisma.store.findMany({ where: { ownerId: userId }, include: { connections: true } });
    for (const s of stores) for (const c of s.connections) await this.conns.disconnect(c);
    await this.prisma.store.updateMany({ where: { ownerId: userId }, data: { deletedAt: new Date() } });
    await this.prisma.subscription.updateMany({
      where: { userId },
      data: { plan: 'free', status: 'canceled', canceledAt: new Date(), nextChargeAt: null },
    });
    // 카카오 앱 연결 끊기 (개인정보를 지우기 전에 카카오 회원번호를 읽어 둔다)
    const before = await this.prisma.user.findUnique({ where: { id: userId }, select: { kakaoId: true } });
    const kakao = before?.kakaoId ? await kakaoUnlink(before.kakaoId) : null;
    await this.prisma.billingMethod.deleteMany({ where: { userId } });
    await this.prisma.pushToken.deleteMany({ where: { userId } });
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        deletedAt: new Date(),
        name: '탈퇴한 사용자',
        email: null,
        phone: null,
        gender: null,
        ageRange: null,
        avatarUrl: null,
        kakaoId: null,
        naverId: null,
        appleId: null,
        googleId: null,
      },
    });
    await this.audit.log({ actorId: userId, action: 'user.delete', target: 'User', targetId: userId, ...(kakao ? { diff: { kakaoUnlink: kakao } } : {}) });
    return { ok: true };
  }
}
