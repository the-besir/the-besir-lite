import { CONSENTS, CONSENT_VERSION, type ConsentKind, type ConsentState } from '@lite/shared';
import { BadRequestException, Body, Controller, Get, Param, Put } from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { CurrentUser } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { AuditService } from '../core/audit.service';
import { PrismaService } from '../prisma/prisma.service';

class ConsentDto {
  @IsBoolean() agreed!: boolean;
}

const KINDS = Object.keys(CONSENTS) as ConsentKind[];

/** 바꿀 수 있는지. 필수 동의는 한 번 동의하면 철회할 수 없다 (철회는 탈퇴로) */
export function consentChangeError(kind: ConsentKind, current: boolean | null, next: boolean): string | null {
  if (CONSENTS[kind].required && current === true && !next) return '필수 동의는 철회할 수 없어요. 철회하려면 탈퇴해 주세요.';
  return null;
}

@Controller()
export class ConsentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('me/consents')
  async list(@CurrentUser() u: AuthUser): Promise<ConsentState[]> {
    const rows = await this.prisma.consent.findMany({ where: { userId: u.id } });
    return KINDS.map((kind) => {
      const r = rows.find((x) => x.kind === kind);
      return { kind, agreed: r ? r.agreed : null, at: r ? r.updatedAt.toISOString() : null };
    });
  }

  @Put('me/consents/:kind')
  async set(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Body() d: ConsentDto): Promise<ConsentState> {
    if (!KINDS.includes(kind as ConsentKind)) throw new BadRequestException('없는 동의 항목이에요.');
    const k = kind as ConsentKind;
    const cur = await this.prisma.consent.findUnique({ where: { userId_kind: { userId: u.id, kind: k } } });
    const err = consentChangeError(k, cur ? cur.agreed : null, d.agreed);
    if (err) throw new BadRequestException(err);
    if (cur && cur.agreed === d.agreed) return { kind: k, agreed: cur.agreed, at: cur.updatedAt.toISOString() };
    const r = await this.prisma.consent.upsert({
      where: { userId_kind: { userId: u.id, kind: k } },
      create: { userId: u.id, kind: k, agreed: d.agreed, version: CONSENT_VERSION },
      update: { agreed: d.agreed, version: CONSENT_VERSION },
    });
    await this.audit.log({ actorId: u.id, action: d.agreed ? 'consent.agree' : 'consent.withdraw', target: 'Consent', targetId: r.id, diff: { kind: k, version: CONSENT_VERSION } });
    return { kind: k, agreed: r.agreed, at: r.updatedAt.toISOString() };
  }
}
