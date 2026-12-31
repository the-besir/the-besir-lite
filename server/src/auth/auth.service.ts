import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Prisma, Role, User } from '@prisma/client';
import { CONSENT_VERSION, REQUIRED_CONSENTS, SIGNUP_TERM_TAGS, TRIAL_DAYS, type ConsentKind, type ProfileInput } from '@lite/shared';
import { devAuth } from '../common/env';
import { J } from '../prisma/json';
import { DEFAULT_TONE } from '../views/views';
import { AccountService } from '../core/account.service';
import { AuditService } from '../core/audit.service';
import { ConnectionOps } from '../core/connection-ops.service';
import { MetaPurge } from '../core/meta-purge.service';
import { PrismaService } from '../prisma/prisma.service';
import { NiceClient } from '../billing/nice.client';
import { decryptField } from '../common/crypto';
import { appleProfile, kakaoProfile, kakaoProfileFromToken, kakaoUnlink, naverProfile, type SocialProfile } from './oauth-providers';
import type { JwtPayload } from './auth.types';
import { googleProfile, operatorAllowed, type GoogleProfile } from './google-login';

type Provider = 'kakao' | 'naver' | 'apple' | 'google';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly account: AccountService,
    private readonly audit: AuditService,
    private readonly conns: ConnectionOps,
    private readonly purge: MetaPurge,
  ) {}

  private token(u: Pick<User, 'id' | 'role'>) {
    const p: JwtPayload = { sub: u.id, role: u.role };
    return this.jwt.sign(p);
  }

  /** 새 사장님: 결제 전(plan free)으로 시작. 결제해야 기능이 열린다 */
  private async createOwner(
    d: { name: string; email: string | null; role?: Role } & Partial<Pick<User, 'avatarUrl' | 'phone' | 'phoneVerified' | 'gender' | 'ageRange'>>,
    login?: { provider: Provider; providerId: string; email?: string | null; phone?: string | null },
  ) {
    return this.prisma.user.create({
      data: {
        ...d,
        role: d.role ?? 'OWNER',
        ...(login ? { accounts: { create: { ...login, lastLoginAt: new Date() } } } : {}),
        // 가입하면 카드 없이 TRIAL_DAYS 일 동안 모든 기능 (끝나면 결제 전 free, billing.renewDue)
        subscription: { create: { plan: 'plus', status: 'trialing', trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 86_400_000) } },
        // 튜토리얼(카드 · 네이버 · 인스타 · 스레드)을 건너뛰어도 화면을 쓸 수 있게 빈 매장을 둔다. 네이버를 연결하면 이 매장에 이어진다
        ...(d.role && d.role !== 'OWNER' ? {} : { stores: { create: { name: '내 매장', industry: 'etc', address: '', tone: J(DEFAULT_TONE) } } }),
      },
    });
  }

  async oauth(
    provider: string,
    code: string,
    redirectUri: string,
    state?: string,
    apple?: { idToken?: string; user?: string },
    /** 앱에서 카카오톡으로 로그인한 토큰 */
    accessToken?: string,
  ) {
    if (provider !== 'apple' && !code && !(provider === 'kakao' && accessToken)) throw new BadRequestException('로그인 코드가 없어요.');
    let p: SocialProfile;
    if (provider === 'kakao') p = accessToken ? await kakaoProfileFromToken(accessToken) : await kakaoProfile(code, redirectUri);
    else if (provider === 'naver') p = await naverProfile(code, state);
    else if (provider === 'apple')
      p = await appleProfile({ code, idToken: apple?.idToken, user: apple?.user, redirectUri });
    else throw new BadRequestException('지원하지 않는 로그인이에요.');
    return this.loginWith(p);
  }

  /**
   * 확인된 소셜 프로필 → 사장님 (시험에서도 쓴다).
   * 1) 이 로그인 수단이 묶인 사람 2) 확인된 연락처(전화번호 · 이메일)가 같은 사람에 새 로그인 수단을 붙임 3) 새 사장님
   * 카카오 · 네이버 · 애플 어느 것으로 들어와도 연락처가 같으면 사장님(users)은 한 명이다.
   */
  async loginWith(p: SocialProfile) {
    const provider = p.provider;
    const login = { provider: p.provider, providerId: p.id, email: p.email, phone: p.phone };
    // 1) 이 로그인 수단으로 들어온 적이 있으면 그 사람
    const acc = await this.prisma.account.findUnique({ where: { provider_providerId: { provider: p.provider, providerId: p.id } }, include: { user: true } });
    let u: User | null = acc?.user ?? null;
    if (u?.deletedAt) throw new ForbiddenException('탈퇴한 계정이에요. 고객센터로 문의해 주세요.');
    let isNew = false;
    let linked = false;
    // 2) 처음 쓰는 로그인 수단: 카카오 · 네이버 · 애플이 확인해 준 연락처가 같은 사장님이 있으면 그 사람에 붙인다.
    //    전화번호는 직접 입력한 번호(phoneVerified=false)와는 합치지 않는다 (남의 번호를 적어 두고 계정을 가로채는 것을 막는다).
    //    이메일은 로그인 공급자가 준 것만 저장되므로(직접 고칠 수 없음) 그대로 비교한다
    let linkedBy: 'phone' | 'email' | null = null;
    if (!u && (p.phone || p.email)) {
      const or: Prisma.UserWhereInput[] = [];
      if (p.phone) or.push({ phone: p.phone, phoneVerified: true });
      if (p.email) or.push({ email: { equals: p.email, mode: 'insensitive' } });
      u = await this.prisma.user.findFirst({
        where: { role: 'OWNER', deletedAt: null, OR: or },
        orderBy: { createdAt: 'asc' },
      });
      if (u) {
        linked = true;
        linkedBy = p.phone && u.phone === p.phone && u.phoneVerified ? 'phone' : 'email';
      }
    }
    if (u) {
      if (acc) await this.prisma.account.update({ where: { id: acc.id }, data: { lastLoginAt: new Date(), email: p.email ?? acc.email, phone: p.phone ?? acc.phone } });
      else await this.prisma.account.create({ data: { ...login, userId: u.id, lastLoginAt: new Date() } });
      // 비어 있는 가입 정보만 채운다 (사장님이 고친 값은 덮지 않는다)
      const fill: Prisma.UserUpdateInput = {};
      if (!u.phone && p.phone) Object.assign(fill, { phone: p.phone, phoneVerified: true });
      // 직접 적은 번호가 카카오 · 네이버가 확인한 번호와 같으면 확인된 것으로
      else if (u.phone && p.phone && u.phone === p.phone && !u.phoneVerified) fill.phoneVerified = true;
      if (!u.gender && p.gender) fill.gender = p.gender;
      if (!u.ageRange && p.ageRange) fill.ageRange = p.ageRange;
      if (!u.email && p.email) fill.email = p.email;
      if ((!u.name?.trim() || u.name === '사장님') && p.name) fill.name = p.name;
      if (Object.keys(fill).length) u = await this.prisma.user.update({ where: { id: u.id }, data: fill });
      if (linked) await this.audit.log({ actorId: u.id, action: 'user.link', target: 'User', targetId: u.id, diff: { provider, by: linkedBy } });
    } else {
      // 3) 새 사장님
      u = await this.createOwner(
        { name: p.name ?? '사장님', email: p.email, avatarUrl: p.avatarUrl, phone: p.phone, phoneVerified: !!p.phone, gender: p.gender, ageRange: p.ageRange },
        login,
      );
      isNew = true;
      await this.audit.log({ actorId: u.id, action: 'user.signup', target: 'User', targetId: u.id, diff: { provider } });
    }
    if (p.agreedTerms?.length) await this.saveSignupTerms(u.id, provider, p.agreedTerms);
    return { token: this.token(u), me: await this.account.me(u.id), isNew, linked };
  }

  /**
   * 가입 정보 화면 저장. 필수 약관 동의 기록이 없으면(애플 · 아이디 로그인, 카카오 · 네이버 약관 조회 실패) 여기서 받는다.
   */
  async saveProfile(userId: string, d: ProfileInput) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, role: true, email: true } });
    if (!(await this.account.termsAgreed(u))) {
      if (!d.agreeTerms) throw new BadRequestException('필수 약관에 동의해 주세요.');
      await this.saveConsents(userId, 'signup', [...REQUIRED_CONSENTS], { age14: true });
    }
    if (d.marketing !== undefined) {
      await this.prisma.consent.upsert({
        where: { userId_kind: { userId, kind: 'marketing' } },
        create: { userId, kind: 'marketing', agreed: d.marketing, version: CONSENT_VERSION },
        update: { agreed: d.marketing, version: CONSENT_VERSION },
      });
    }
    return this.account.updateProfile(userId, { name: d.name, gender: d.gender, ageRange: d.ageRange, phone: d.phone });
  }

  /** 동의 항목을 동의로 남긴다. 이미 동의한 것은 그대로 */
  private async saveConsents(userId: string, via: string, kinds: ConsentKind[], extra: Record<string, unknown> = {}) {
    const cur = kinds.length ? await this.prisma.consent.findMany({ where: { userId, kind: { in: kinds } } }) : [];
    const todo = kinds.filter((k) => !cur.some((c) => c.kind === k && c.agreed));
    for (const kind of todo)
      await this.prisma.consent.upsert({
        where: { userId_kind: { userId, kind } },
        create: { userId, kind, agreed: true, version: CONSENT_VERSION },
        update: { agreed: true, version: CONSENT_VERSION },
      });
    if (todo.length || Object.keys(extra).length)
      await this.audit.log({ actorId: userId, action: 'consent.agree', target: 'User', targetId: userId, diff: { via, kinds: todo, version: CONSENT_VERSION, ...extra } });
  }

  /**
   * 카카오 · 네이버 간편가입 동의 화면에서 동의한 약관을 동의 항목으로 남긴다.
   * 아직 동의 기록이 없거나 미동의인 것만 동의로 바꾼다 (이미 동의한 것은 그대로).
   */
  private async saveSignupTerms(userId: string, provider: Provider, tags: string[]) {
    const kinds = [...new Set(tags.map((t) => SIGNUP_TERM_TAGS[t]).filter((k): k is ConsentKind => !!k))];
    await this.saveConsents(userId, provider, kinds, tags.includes('user_age_check') ? { tags, age14: true } : {});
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
    const acc = await this.prisma.account.findUnique({ where: { provider_providerId: { provider: 'google', providerId: g.id } }, include: { user: true } });
    let u: User | null = acc?.user ?? null;
    if (u && (u.deletedAt || u.role !== 'OPERATOR')) throw deny();
    if (acc) await this.prisma.account.update({ where: { id: acc.id }, data: { lastLoginAt: new Date() } });
    if (!u) {
      const byEmail = await this.prisma.user.findFirst({
        where: { role: 'OPERATOR', deletedAt: null, accounts: { none: { provider: 'google' } }, email: { equals: g.email, mode: 'insensitive' } },
      });
      if (byEmail) {
        await this.prisma.account.create({ data: { userId: byEmail.id, provider: 'google', providerId: g.id, email: g.email, lastLoginAt: new Date() } });
        u = byEmail.avatarUrl ? byEmail : await this.prisma.user.update({ where: { id: byEmail.id }, data: { avatarUrl: g.avatarUrl } });
      } else if (operatorAllowed(g)) {
        u = await this.createOwner(
          { role: 'OPERATOR', name: g.name ?? g.email.split('@')[0], email: g.email, avatarUrl: g.avatarUrl },
          { provider: 'google', providerId: g.id, email: g.email },
        );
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

  /**
   * 탈퇴: 연결 · 비번 · 세션 삭제, 맥 프로필 삭제 작업, 구독 해지, 개인정보 지움.
   * 인스타 · 스레드에서 가져온 댓글 · 게시물 · 미디어 파일 · 지표 · 그 주 리포트는 모든 매장에서 지운다 (네이버 · 배달앱 기록은 그대로)
   */
  async deleteMe(userId: string) {
    const stores = await this.prisma.store.findMany({ where: { ownerId: userId }, include: { connections: true } });
    for (const s of stores) for (const c of s.connections) await this.conns.disconnect(c);
    const purged = await this.purge.purge(stores.map((s) => s.id), ['ig', 'th']);
    await this.prisma.store.updateMany({ where: { ownerId: userId }, data: { deletedAt: new Date() } });
    await this.prisma.subscription.updateMany({
      where: { userId },
      data: { plan: 'free', status: 'canceled', canceledAt: new Date(), nextChargeAt: null },
    });
    // 카카오 앱 연결 끊기 (개인정보를 지우기 전에 카카오 회원번호를 읽어 둔다)
    const kakaoIds = (await this.prisma.account.findMany({ where: { userId, provider: 'kakao' }, select: { providerId: true } })).map((a) => a.providerId);
    const kakao = kakaoIds.length ? await Promise.all(kakaoIds.map((id) => kakaoUnlink(id))) : null;
    // 같은 카카오 · 네이버로 다시 가입하면 새 사장님이 되도록 로그인 수단을 지운다
    await this.prisma.account.deleteMany({ where: { userId } });
    // 나이스 빌키도 지운다 (실패해도 탈퇴는 계속)
    const bm = await this.prisma.billingMethod.findUnique({ where: { userId } });
    const bid = bm?.provider === 'nicepay' ? decryptField(bm.methodKeyEnc) : null;
    if (bid) await new NiceClient().expire(bid, `del_${Date.now()}_${userId.slice(-8)}`).catch(() => undefined);
    await this.prisma.billingMethod.deleteMany({ where: { userId } });
    await this.prisma.pushToken.deleteMany({ where: { userId } });
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        deletedAt: new Date(),
        name: '탈퇴한 사용자',
        email: null,
        phone: null,
        phoneVerified: false,
        gender: null,
        ageRange: null,
        avatarUrl: null,
      },
    });
    await this.audit.log({ actorId: userId, action: 'user.delete', target: 'User', targetId: userId, diff: { purged, ...(kakao ? { kakaoUnlink: kakao } : {}) } });
    return { ok: true };
  }
}
