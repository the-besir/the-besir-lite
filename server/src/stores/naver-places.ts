import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import type { Industry } from '@lite/shared';
import type { Connection, Store } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types';
import { canAddStore } from '../billing/limits';
import { AccountService } from '../core/account.service';
import { AuditService } from '../core/audit.service';
import { ConnectionsService } from '../connections/connections.service';
import { JobsService } from '../jobs/jobs.service';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { DEFAULT_TONE, toStore } from '../views/views';

/** 맥미니가 스마트플레이스에서 읽어 온 매장 (naver.login 결과의 places) */
export interface NaverPlace {
  placeId: string;
  name: string;
  address: string;
  category: string | null;
}

/** naver.login 결과 → 매장 목록. placeId 는 지도 번호(숫자)만 */
export function parsePlaces(result: unknown): NaverPlace[] {
  const L = (result as { places?: unknown } | null)?.places;
  if (!Array.isArray(L)) return [];
  const out: NaverPlace[] = [];
  for (const raw of L.slice(0, 50)) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const placeId = String(o.placeId ?? '').trim();
    const name = typeof o.name === 'string' ? o.name.trim() : '';
    if (!/^\d{4,}$/.test(placeId) || !name || out.some((p) => p.placeId === placeId)) continue;
    out.push({
      placeId,
      name: name.slice(0, 60),
      address: typeof o.address === 'string' ? o.address.trim().slice(0, 200) : '',
      category: typeof o.category === 'string' && o.category.trim() ? o.category.trim().slice(0, 60) : null,
    });
  }
  return out;
}

const INDUSTRY_WORDS: [Industry, RegExp][] = [
  ['cafe', /카페|디저트|커피|빙수|베이글/],
  ['bakery', /베이커리|제과|빵|도넛/],
  ['chicken', /치킨|닭강정/],
  ['pizza', /피자/],
  ['bar', /주점|호프|포차|와인|바\b|이자카야|술집|맥주/],
  ['japanese', /일식|초밥|스시|라멘|돈가스|우동|오마카세/],
  ['chinese', /중식|중국|마라|짜장|양꼬치|딤섬/],
  ['western', /양식|파스타|스테이크|이탈리|프랑스|브런치|햄버거|버거/],
  ['snack', /분식|떡볶이|김밥/],
  ['korean', /한식|국밥|고기|갈비|삼겹|찌개|백반|냉면|족발|보쌈|곱창|해장|칼국수|한정식|국수/],
];

/** 네이버 업종 글 → 우리 업종 */
export function industryOf(category: string | null): Industry {
  if (!category) return 'etc';
  for (const [k, re] of INDUSTRY_WORDS) if (re.test(category)) return k;
  return 'etc';
}

/**
 * 네이버 계정 연결로 매장 정하기 (매장 등록 화면 없음).
 * 1) 사장님이 스마트플레이스 아이디 · 비번을 넣으면, 매장이 없을 때 임시 매장("내 매장")에 네이버 연결을 만든다
 * 2) 맥미니가 로그인하면서 그 계정이 관리하는 매장 목록(places)을 돌려준다
 * 3) 첫 매장은 임시 매장을 채우고, 나머지는 요금제에 포함된 매장 수까지 새로 만든다 (추가 요금 매장은 사장님이 직접)
 */
@Injectable()
export class NaverPlacesService {
  private readonly logger = new Logger(NaverPlacesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly account: AccountService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    private readonly conns: ConnectionsService,
  ) {}

  /**
   * 처음 연결: 매장이 없으면 임시 매장을 만들고 네이버 로그인 작업을 쌓는다.
   * newStore: 다른 네이버 계정의 매장을 더할 때 (요금제 매장 수 확인)
   */
  async connect(u: AuthUser, username: string, password: string, newStore = false) {
    if (!username.trim() || !password) throw new BadRequestException('네이버 아이디와 비밀번호를 적어 주세요.');
    let store = newStore ? null : await this.prisma.store.findFirst({ where: { ownerId: u.id, deletedAt: null }, orderBy: { createdAt: 'asc' } });
    if (newStore) {
      const plan = await this.account.setupPlan(u.id);
      const ok = canAddStore(plan, await this.prisma.store.count({ where: { ownerId: u.id, deletedAt: null } }));
      if (!ok.ok) throw new ForbiddenException(ok.reason);
    }
    if (!store) {
      store = await this.prisma.store.create({ data: { ownerId: u.id, name: '내 매장', industry: 'etc', address: '', tone: J(DEFAULT_TONE) } });
      await this.audit.log({ actorId: u.id, action: 'store.create', target: 'Store', targetId: store.id, diff: { via: 'naver' } });
    }
    const connection = await this.conns.connectPassword(u, store.id, 'naver', username, password);
    return { store: toStore(store), connection };
  }

  /**
   * 맥미니 로그인 결과의 매장 목록을 매장으로. 이미 있는 placeId 는 건너뛴다.
   * 새로 생긴 매장의 네이버 연결은 같은 계정 · 세션을 복사한다. 리뷰 수집 대상 연결 id 를 돌려준다
   */
  async sync(conn: Connection & { store: Store }, places: NaverPlace[]) {
    const ownerId = conn.store.ownerId;
    const touched = new Set<string>([conn.id]);
    if (!places.length) return { created: 0, skipped: 0, touched: [...touched] };
    const mine = await this.prisma.store.findMany({ where: { ownerId, deletedAt: null } });
    const have = new Set(mine.map((s) => s.placeId).filter(Boolean));
    const fresh = places.filter((p) => !have.has(p.placeId));
    let created = 0;
    let skipped = 0;
    for (const p of fresh) {
      // 지금 연결한 매장이 아직 비어 있으면 거기에 채운다
      const cur = await this.prisma.store.findUniqueOrThrow({ where: { id: conn.storeId } });
      if (!cur.placeId) {
        await this.prisma.store.update({
          where: { id: cur.id },
          data: { placeId: p.placeId, name: cur.name === '내 매장' ? p.name : cur.name, address: cur.address || p.address, industry: cur.industry === 'etc' ? industryOf(p.category) : cur.industry },
        });
        continue;
      }
      const plan = await this.account.setupPlan(ownerId);
      const count = await this.prisma.store.count({ where: { ownerId, deletedAt: null } });
      if (plan.stores != null && count >= plan.stores) {
        skipped++;
        continue;
      }
      const s = await this.prisma.store.create({
        data: { ownerId, name: p.name, industry: industryOf(p.category), address: p.address, placeId: p.placeId, tone: J(DEFAULT_TONE) },
      });
      const c = await this.prisma.connection.create({
        data: {
          storeId: s.id,
          channel: 'naver',
          status: 'connected',
          account: conn.account,
          usernameEnc: conn.usernameEnc,
          passwordEnc: conn.passwordEnc,
          sessionEnc: conn.sessionEnc,
          sessionWorkerId: null,
          workerId: conn.workerId,
          nextCollectAt: new Date(),
        },
      });
      touched.add(c.id);
      created++;
      await this.audit.log({ actorId: ownerId, action: 'store.create', target: 'Store', targetId: s.id, diff: { via: 'naver', placeId: p.placeId } });
    }
    if (created || skipped) this.logger.log(`네이버 매장 ${places.length}곳: 새로 ${created}, 요금제 초과 ${skipped}`);
    return { created, skipped, touched: [...touched] };
  }
}
