import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { Industry, ToneSettings } from '@lite/shared';
import type { AuthUser } from '../auth/auth.types';
import { StoreAccess } from '../auth/store-access';
import { canAddStore } from '../billing/limits';
import { AccountService } from '../core/account.service';
import { AuditService } from '../core/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { DEFAULT_TONE, isIndustry, toStore, toneOf } from '../views/views';
import { placeIdOf } from './places';

@Injectable()
export class StoresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccess,
    private readonly account: AccountService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
  ) {}

  async list(u: AuthUser) {
    const L = await this.prisma.store.findMany({ where: { ownerId: u.id, deletedAt: null }, orderBy: { createdAt: 'asc' } });
    return L.map(toStore);
  }

  /** 요금제 매장 수 확인 → 만들고 공개 리뷰 읽기 작업을 바로 쌓는다 */
  async create(u: AuthUser, d: { name: string; industry: string; address?: string; placeId?: string | null }) {
    if (!isIndustry(d.industry)) throw new BadRequestException('업종을 골라 주세요.');
    const plan = await this.account.plan(u.id);
    const count = await this.prisma.store.count({ where: { ownerId: u.id, deletedAt: null } });
    const ok = canAddStore(plan, count);
    if (!ok.ok) throw new ForbiddenException(ok.reason);
    const placeId = d.placeId ? (placeIdOf(d.placeId) ?? (/^\d{5,}$/.test(d.placeId.trim()) ? d.placeId.trim() : null)) : null;
    const s = await this.prisma.store.create({
      data: {
        ownerId: u.id,
        name: d.name.trim(),
        industry: d.industry,
        address: d.address?.trim() ?? '',
        placeId,
        tone: J(DEFAULT_TONE),
      },
    });
    if (placeId)
      await this.jobs.enqueue('naver.public-reviews', { storeId: s.id, placeId, max: 50 }, {
        storeId: s.id,
        priority: 3,
        dedupeKey: `public-reviews:${s.id}`,
      });
    await this.audit.log({ actorId: u.id, action: 'store.create', target: 'Store', targetId: s.id, diff: { extra: ok.extra } });
    return toStore(s);
  }

  async update(
    u: AuthUser,
    id: string,
    d: { name?: string; industry?: string; address?: string; placeId?: string | null; tone?: Partial<Omit<ToneSettings, 'autoReply'>> & { autoReply?: Partial<ToneSettings['autoReply']> } },
  ) {
    const s = await this.access.store(u, id);
    if (d.industry && !isIndustry(d.industry)) throw new BadRequestException('업종을 골라 주세요.');
    const tone = d.tone ? toneOf({ ...toneOf(s.tone), ...d.tone, autoReply: { ...toneOf(s.tone).autoReply, ...(d.tone.autoReply ?? {}) } }) : undefined;
    const placeId =
      d.placeId === undefined ? undefined : d.placeId ? (placeIdOf(d.placeId) ?? (/^\d{5,}$/.test(d.placeId.trim()) ? d.placeId.trim() : null)) : null;
    const next = await this.prisma.store.update({
      where: { id },
      data: {
        name: d.name?.trim() || undefined,
        industry: (d.industry as Industry | undefined) ?? undefined,
        address: d.address?.trim(),
        placeId,
        tone: tone ? J(tone) : undefined,
      },
    });
    if (placeId && placeId !== s.placeId)
      await this.jobs.enqueue('naver.public-reviews', { storeId: id, placeId, max: 50 }, {
        storeId: id,
        priority: 3,
        dedupeKey: `public-reviews:${id}`,
      });
    return toStore(next);
  }
}
