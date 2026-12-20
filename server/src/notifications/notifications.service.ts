import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { PushMessage, PushProvider } from './push';

export const PUSH_PROVIDER = 'PUSH_PROVIDER';

export interface NotifySettings {
  badReview: boolean;
  dailyDigest: boolean;
  weeklyReport: boolean;
  challenge: boolean;
}

export const DEFAULT_NOTIFY: NotifySettings = {
  badReview: true,
  dailyDigest: true,
  weeklyReport: true,
  challenge: true,
};

/** 알림 종류 → 설정 칸. 없는 종류는 늘 보낸다 (결제 · 연결 끊김) */
const SETTING_OF: Record<string, keyof NotifySettings> = {
  'review.bad': 'badReview',
  'digest.daily': 'dailyDigest',
  'report.weekly': 'weeklyReport',
  'connection.challenge': 'challenge',
};

export function notifySettingsOf(v: unknown): NotifySettings {
  const o = (v ?? {}) as Partial<NotifySettings>;
  return {
    badReview: o.badReview ?? true,
    dailyDigest: o.dailyDigest ?? true,
    weeklyReport: o.weeklyReport ?? true,
    challenge: o.challenge ?? true,
  };
}

/** 앱 알림함에 남기고 같은 내용을 기기로 보낸다. 실패해도 던지지 않는다 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
  ) {}

  async notify(userId: string, kind: string, m: PushMessage) {
    try {
      const u = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { notify: true, deletedAt: true },
      });
      if (!u || u.deletedAt) return;
      await this.prisma.notification.create({
        data: { userId, kind, title: m.title, body: m.body, link: m.link ?? null },
      });
      const key = SETTING_OF[kind];
      if (key && !notifySettingsOf(u.notify)[key]) return;
      const tokens = await this.prisma.pushToken.findMany({ where: { userId } });
      for (const t of tokens) {
        const r = await this.push.send(t, m).catch(() => ({ ok: false, dead: false }));
        if (!r.ok && r.dead) await this.prisma.pushToken.delete({ where: { id: t.id } }).catch(() => undefined);
      }
    } catch (e) {
      this.logger.warn(`알림 실패 ${kind}: ${(e as Error).message}`);
    }
  }

  /** 매장 주인에게 */
  async notifyStoreOwner(storeId: string, kind: string, m: PushMessage) {
    const s = await this.prisma.store.findUnique({ where: { id: storeId }, select: { ownerId: true } });
    if (s) await this.notify(s.ownerId, kind, m);
  }

  /** 운영자 전원에게 (맥미니 끊김 등) */
  async notifyOperators(kind: string, m: PushMessage) {
    const L = await this.prisma.user.findMany({ where: { role: 'OPERATOR', deletedAt: null }, select: { id: true } });
    for (const u of L) await this.notify(u.id, kind, m);
  }
}
