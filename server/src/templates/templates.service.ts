import { Injectable, NotFoundException } from '@nestjs/common';
import type { PostTemplate, TemplateRatio, TemplateSlot, ToneTemplate } from '@lite/shared';
import { AuditService } from '../core/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { cleanSlots, toPostTemplate, toToneTemplate } from './templates';

export interface ToneTemplateInput {
  name: string;
  description?: string;
  guide: string;
  samples?: string[];
  emoji?: boolean;
  active?: boolean;
  order?: number;
}

export interface PostTemplateInput {
  name: string;
  description?: string;
  ratio: TemplateRatio;
  frameUrl?: string | null;
  slots?: TemplateSlot[];
  kinds?: ('image' | 'video')[];
  active?: boolean;
  order?: number;
}

const samplesOf = (L?: string[]) => (L ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 5).map((s) => s.slice(0, 300));
const kindsOf = (L?: string[]) => {
  const k = [...new Set((L ?? ['image', 'video']).filter((x) => x === 'image' || x === 'video'))];
  return k.length ? k : ['image', 'video'];
};

/** 말투 · 게시글 템플릿 (운영자가 등록, 사장님은 켜진 것만 본다) */
@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* ───────── 사장님 ───────── */

  async activeTones(): Promise<ToneTemplate[]> {
    const L = await this.prisma.toneTemplate.findMany({ where: { active: true }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] });
    return L.map(toToneTemplate);
  }

  async activePosts(): Promise<PostTemplate[]> {
    const L = await this.prisma.postTemplate.findMany({ where: { active: true }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] });
    return L.map(toPostTemplate);
  }

  /* ───────── 운영자: 말투 ───────── */

  async tones(): Promise<ToneTemplate[]> {
    const L = await this.prisma.toneTemplate.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] });
    return L.map(toToneTemplate);
  }

  async createTone(actorId: string, d: ToneTemplateInput) {
    const t = await this.prisma.toneTemplate.create({
      data: {
        name: d.name.trim(),
        description: d.description?.trim() ?? '',
        guide: d.guide.trim(),
        samples: samplesOf(d.samples),
        emoji: d.emoji ?? false,
        active: d.active ?? true,
        order: d.order ?? 0,
      },
    });
    await this.audit.log({ actorId, action: 'template.tone.create', target: 'ToneTemplate', targetId: t.id });
    return toToneTemplate(t);
  }

  async updateTone(actorId: string, id: string, d: Partial<ToneTemplateInput>) {
    await this.toneOr404(id);
    const t = await this.prisma.toneTemplate.update({
      where: { id },
      data: {
        name: d.name?.trim(),
        description: d.description?.trim(),
        guide: d.guide?.trim(),
        samples: d.samples ? samplesOf(d.samples) : undefined,
        emoji: d.emoji,
        active: d.active,
        order: d.order,
      },
    });
    await this.audit.log({ actorId, action: 'template.tone.update', target: 'ToneTemplate', targetId: id });
    return toToneTemplate(t);
  }

  /** 지우면 이 템플릿을 고른 매장은 기본 말투로 돌아간다 (답글 만들 때 못 찾으면 무시) */
  async deleteTone(actorId: string, id: string) {
    await this.toneOr404(id);
    await this.prisma.toneTemplate.delete({ where: { id } });
    await this.audit.log({ actorId, action: 'template.tone.delete', target: 'ToneTemplate', targetId: id });
    return { ok: true };
  }

  /* ───────── 운영자: 게시글 ───────── */

  async posts(): Promise<PostTemplate[]> {
    const L = await this.prisma.postTemplate.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] });
    return L.map(toPostTemplate);
  }

  async createPost(actorId: string, d: PostTemplateInput) {
    const t = await this.prisma.postTemplate.create({
      data: {
        name: d.name.trim(),
        description: d.description?.trim() ?? '',
        ratio: d.ratio,
        frameUrl: d.frameUrl || null,
        slots: cleanSlots(d.slots) as object[],
        kinds: kindsOf(d.kinds),
        active: d.active ?? true,
        order: d.order ?? 0,
      },
    });
    await this.audit.log({ actorId, action: 'template.post.create', target: 'PostTemplate', targetId: t.id });
    return toPostTemplate(t);
  }

  async updatePost(actorId: string, id: string, d: Partial<PostTemplateInput>) {
    await this.postOr404(id);
    const t = await this.prisma.postTemplate.update({
      where: { id },
      data: {
        name: d.name?.trim(),
        description: d.description?.trim(),
        ratio: d.ratio,
        frameUrl: d.frameUrl === undefined ? undefined : d.frameUrl || null,
        slots: d.slots ? (cleanSlots(d.slots) as object[]) : undefined,
        kinds: d.kinds ? kindsOf(d.kinds) : undefined,
        active: d.active,
        order: d.order,
      },
    });
    await this.audit.log({ actorId, action: 'template.post.update', target: 'PostTemplate', targetId: id });
    return toPostTemplate(t);
  }

  /** 이미 올린 게시글은 그대로 (결과 파일에 이미 입혀져 있다) */
  async deletePost(actorId: string, id: string) {
    await this.postOr404(id);
    await this.prisma.postTemplate.delete({ where: { id } });
    await this.audit.log({ actorId, action: 'template.post.delete', target: 'PostTemplate', targetId: id });
    return { ok: true };
  }

  private async toneOr404(id: string) {
    const t = await this.prisma.toneTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('말투 템플릿이 없어요.');
    return t;
  }

  private async postOr404(id: string) {
    const t = await this.prisma.postTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('게시글 템플릿이 없어요.');
    return t;
  }
}
