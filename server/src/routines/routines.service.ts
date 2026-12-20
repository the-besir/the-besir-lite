import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { env } from '../common/env';
import { JobsService } from '../jobs/jobs.service';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { latestSlot, parseCron } from './cron';

export interface RoutineDef {
  key: string;
  /** cron (분 시 일 월 요일, 한국 시간) */
  schedule: string;
  run: (slot: string) => Promise<Record<string, unknown>>;
}

/**
 * 루틴 엔진 (안성깍두기 routines 축소판). 1분마다 일정이 된 루틴을 실행한다.
 * 실행 기록 id 를 "키@예정 시각"으로 써서 서버가 여러 대여도 한 번만 돈다. ROUTINES=off · JOB_WORKER=off 면 끈다.
 * 리스가 끝난 작업 정리도 30초마다 여기서 한다.
 */
@Injectable()
export class RoutinesService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RoutinesService.name);
  private readonly defs = new Map<string, RoutineDef>();
  private readonly done = new Set<string>();
  private readonly running = new Set<string>();
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
  ) {}

  define(def: RoutineDef) {
    parseCron(def.schedule);
    this.defs.set(def.key, def);
  }

  onApplicationBootstrap() {
    if (env('JOB_WORKER') === 'off' || env('ROUTINES') === 'off') return;
    this.timers.push(setInterval(() => void this.jobs.requeueExpired(), 30_000));
    this.timers.push(setInterval(() => void this.tick().catch((e: Error) => this.logger.warn(e.message)), 60_000));
    setTimeout(() => void this.tick().catch((e: Error) => this.logger.warn(e.message)), 5_000);
    this.logger.log(`루틴 ${this.defs.size}개 시작`);
  }

  onApplicationShutdown() {
    this.timers.forEach(clearInterval);
  }

  async tick(now = new Date()) {
    for (const def of this.defs.values()) {
      const t = latestSlot(parseCron(def.schedule), now, 10);
      if (!t) continue;
      const id = `${def.key}@${t.slot}`;
      if (this.done.has(id)) continue;
      this.done.add(id);
      if (this.done.size > 5000) this.done.clear();
      void this.run(def, t.slot, id);
    }
  }

  private async run(def: RoutineDef, slot: string, id: string) {
    if (this.running.has(def.key)) return;
    try {
      await this.prisma.routineRun.create({ data: { id, routineKey: def.key, status: 'running' } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return;
      throw e;
    }
    this.running.add(def.key);
    let status = 'ok';
    let summary: Record<string, unknown> | undefined;
    let error: string | null = null;
    try {
      summary = await def.run(slot);
      if (typeof summary.status === 'string') status = summary.status;
    } catch (e) {
      status = 'failed';
      error = (e as Error).message.slice(0, 1000);
      this.logger.warn(`루틴 ${def.key} 실패: ${error}`);
    } finally {
      this.running.delete(def.key);
    }
    await this.prisma.routineRun
      .update({ where: { id }, data: { status, summary: summary ? J(summary) : undefined, error, finishedAt: new Date() } })
      .catch(() => undefined);
  }
}
