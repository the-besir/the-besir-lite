import { Injectable } from '@nestjs/common';
import { Prisma, type Connection } from '@prisma/client';
import { JobsService } from '../jobs/jobs.service';
import { PrismaService } from '../prisma/prisma.service';

/** 맥미니 프로필 이름 (수집기 profiles/lite/<connectionId>) */
export const profileOf = (connectionId: string) => `lite/${connectionId}`;

/** 연결 끊기: 비번 · 토큰 · 세션을 지우고, 담당 맥에 프로필 삭제를 보낸다 (8.3) */
@Injectable()
export class ConnectionOps {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
  ) {}

  async disconnect(c: Connection) {
    await this.jobs.cancelForConnection(c.id);
    if (c.workerId)
      await this.jobs.enqueue(
        'profile.delete',
        { profile: profileOf(c.id), channel: c.channel },
        { pinWorkerId: c.workerId, priority: 5, maxAttempts: 5 },
      );
    await this.prisma.connection.update({
      where: { id: c.id },
      data: {
        status: 'none',
        account: null,
        usernameEnc: null,
        passwordEnc: null,
        oauthEnc: null,
        sessionEnc: null,
        sessionWorkerId: null,
        workerId: null,
        challenge: Prisma.DbNull,
        error: null,
        nextCollectAt: null,
      },
    });
  }
}
