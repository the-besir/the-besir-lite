import type { PostTemplate, TemplateRatio, TemplateSlot, ToneTemplate } from '@lite/shared';
import { TEMPLATE_RATIOS } from '@lite/shared';
import type { PostTemplate as PostTemplateRow, ToneTemplate as ToneTemplateRow } from '@prisma/client';

const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const COLOR = /^#[0-9a-f]{3,8}$/i;

/** 글자 자리 다듬기 (운영자 입력 · DB 값 공통). 비율 값은 0~1 로, 이상한 값은 기본값으로 */
export function cleanSlots(v: unknown): TemplateSlot[] {
  const L = Array.isArray(v) ? v : [];
  const seen = new Set<string>();
  const out: TemplateSlot[] = [];
  for (const raw of L.slice(0, 8)) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const key = typeof o.key === 'string' ? o.key.trim().replace(/[^\w-]/g, '').slice(0, 30) : '';
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const weight = [400, 700, 900].includes(Number(o.weight)) ? (Number(o.weight) as 400 | 700 | 900) : 700;
    const align = o.align === 'left' || o.align === 'right' ? o.align : 'center';
    out.push({
      key,
      label: typeof o.label === 'string' && o.label.trim() ? o.label.trim().slice(0, 30) : key,
      placeholder: typeof o.placeholder === 'string' ? o.placeholder.slice(0, 80) : '',
      x: clamp(o.x, 0, 1, 0.1),
      y: clamp(o.y, 0, 1, 0.8),
      w: clamp(o.w, 0.05, 1, 0.8),
      size: clamp(o.size, 0.01, 0.3, 0.06),
      color: typeof o.color === 'string' && COLOR.test(o.color) ? o.color : '#ffffff',
      align,
      weight,
      background: typeof o.background === 'string' && COLOR.test(o.background) ? o.background : null,
      maxLength: Math.round(clamp(o.maxLength, 1, 80, 20)),
    });
  }
  return out;
}

export const isRatio = (v: unknown): v is TemplateRatio => typeof v === 'string' && v in TEMPLATE_RATIOS;

export function toPostTemplate(t: PostTemplateRow): PostTemplate {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    ratio: isRatio(t.ratio) ? t.ratio : '1:1',
    frameUrl: t.frameUrl,
    slots: cleanSlots(t.slots),
    kinds: t.kinds.filter((k): k is 'image' | 'video' => k === 'image' || k === 'video'),
    active: t.active,
    order: t.order,
  };
}

export function toToneTemplate(t: ToneTemplateRow): ToneTemplate {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    guide: t.guide,
    samples: t.samples,
    emoji: t.emoji,
    active: t.active,
    order: t.order,
  };
}
