'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ImagePlus, Plus, Store, Trash2, Upload, X } from 'lucide-react';
import { TEMPLATE_RATIOS, type PostTemplate, type TemplateRatio, type TemplateSlot } from '@lite/shared';
import { Badge, Button, Card, Chip, Field, Input, Segmented, Sheet, Skeleton, Switch, cn, loadImage, renderTemplate, useToast, type MediaSource } from '@lite/ui';
import { api, type PostTemplateInput } from '@/lib/api';
import { invalidate } from '@/lib/query';

const RATIOS = Object.keys(TEMPLATE_RATIOS) as TemplateRatio[];
const KIND_LABEL = { image: '사진', video: '영상' } as const;
const SAMPLE_STORE = '온기식당';

/* ───────── 미리보기 배경 · 그리기 ───────── */

const bgCache = new Map<TemplateRatio, HTMLCanvasElement>();
/** 사진 대신 깔 예시 배경 (따뜻한 그라데이션 + 동그라미 몇 개) */
function sampleBg(ratio: TemplateRatio) {
  const hit = bgCache.get(ratio);
  if (hit) return hit;
  const { w, h } = TEMPLATE_RATIOS[ratio];
  const c = document.createElement('canvas');
  c.width = w / 4;
  c.height = h / 4;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, c.width, c.height);
  g.addColorStop(0, '#c8a27a');
  g.addColorStop(0.55, '#8a6a52');
  g.addColorStop(1, '#3d3a46');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  const dots: [number, number, number, string][] = [
    [0.3, 0.42, 0.26, 'rgba(255,236,210,0.55)'],
    [0.68, 0.55, 0.2, 'rgba(240,190,140,0.5)'],
    [0.5, 0.5, 0.12, 'rgba(255,255,255,0.35)'],
  ];
  for (const [x, y, r, col] of dots) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x * c.width, y * c.height, r * c.width, 0, Math.PI * 2);
    ctx.fill();
  }
  bgCache.set(ratio, c);
  return c;
}

const dpr = () => (typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1));

/** 템플릿 그림. 값이 바뀔 때마다 다시 그린다. 글자 자리 상자는 점선으로 위에 겹쳐 보여 준다 */
function Preview({
  t,
  media,
  frame,
  texts,
  storeName,
  scale,
  boxes,
  className,
  maxW,
}: {
  t: Pick<PostTemplate, 'ratio' | 'frameUrl' | 'slots'>;
  media?: MediaSource | null;
  frame?: HTMLImageElement | null;
  texts?: Record<string, string>;
  storeName?: string;
  scale: number;
  boxes?: boolean;
  className?: string;
  maxW: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const seq = useRef(0);
  const { w, h } = TEMPLATE_RATIOS[t.ratio];
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const n = ++seq.current;
    // 그리는 중에 값이 바뀌면 앞의 결과는 버린다 (그린 뒤에 옮겨 그리기)
    const off = document.createElement('canvas');
    void renderTemplate({ template: t, media: media ?? sampleBg(t.ratio), frame, texts, storeName, scale: scale * dpr(), canvas: off })
      .then(() => {
        if (n !== seq.current) return;
        c.width = off.width;
        c.height = off.height;
        c.getContext('2d')!.drawImage(off, 0, 0);
      })
      .catch(() => {});
  }, [t, media, frame, texts, storeName, scale]);

  return (
    <div
      className={cn('relative mx-auto overflow-hidden rounded-xl bg-muted shadow-card', className)}
      style={{ aspectRatio: `${w} / ${h}`, width: `min(100%, ${maxW}px, calc(62vh * ${w / h}))` }}
    >
      <canvas ref={ref} className="absolute inset-0 size-full" />
      {boxes &&
        t.slots.map((s) => (
          <div
            key={s.key}
            className="pointer-events-none absolute border border-dashed border-white/90 outline outline-1 outline-dashed outline-black/40"
            style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%`, width: `${s.w * 100}%`, height: `${((s.size * 1.25 * w) / h) * 100}%` }}
          >
            <span className="absolute -top-4 left-0 rounded bg-black/60 px-1 text-[9px] leading-4 whitespace-nowrap text-white">{s.label || s.key}</span>
          </div>
        ))}
    </div>
  );
}

/* ───────── 목록 ───────── */

export function PostTab({ list, error, adding }: { list?: PostTemplate[]; error?: Error; adding: number }) {
  const [edit, setEdit] = useState<PostTemplate | 'new' | null>(null);
  useEffect(() => {
    if (adding > 0) setEdit('new');
  }, [adding]);

  if (error && !list) return <div className="rounded-2xl border border-line bg-card py-14 text-center text-sm text-bad">{error.message}</div>;
  return (
    <>
      {!list ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : !list.length ? (
        <div className="rounded-2xl border border-line bg-card py-14 text-center text-sm text-ink-3">게시글 템플릿이 없어요. 오른쪽 위에서 추가해 주세요</div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {list.map((t) => (
            <Card key={t.id} as="article" className="cursor-pointer overflow-hidden transition hover:shadow-pop" onClick={() => setEdit(t)}>
              <div className="flex aspect-square items-center justify-center bg-muted p-3">
                <Preview t={t} storeName={SAMPLE_STORE} scale={0.2} maxW={400} className="h-full w-auto! shadow-none" />
              </div>
              <div className="p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 truncate text-sm font-semibold">{t.name}</div>
                  <Badge tone={t.active ? 'ok' : 'neutral'} dot className="h-5 px-1.5 text-[11px]">
                    {t.active ? '켜짐' : '꺼짐'}
                  </Badge>
                </div>
                <div className="mt-0.5 truncate text-xs text-ink-3">
                  {t.ratio} · {t.kinds.map((k) => KIND_LABEL[k]).join(' · ') || '종류 없음'} · 글자 {t.slots.length}개
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      <PostSheet key={edit === 'new' ? `new${adding}` : (edit?.id ?? 'none')} edit={edit} nextOrder={Math.max(0, ...(list ?? []).map((t) => t.order)) + 1} onClose={() => setEdit(null)} />
    </>
  );
}

/* ───────── 편집 ───────── */

const newSlot = (keys: string[]): TemplateSlot => {
  let n = keys.length + 1;
  while (keys.includes(`text${n}`)) n++;
  return { key: `text${n}`, label: `글자 ${n}`, placeholder: '여기에 글', x: 0.1, y: 0.1, w: 0.8, size: 0.06, color: '#ffffff', align: 'center', weight: 700, background: null, maxLength: 20 };
};
const STORE_SLOT: TemplateSlot = { key: 'storeName', label: '매장 이름', placeholder: '매장 이름', x: 0.1, y: 0.88, w: 0.8, size: 0.045, color: '#ffffff', align: 'center', weight: 700, background: '#00000099', maxLength: 20 };

const EMPTY: PostTemplateInput = { name: '', description: '', ratio: '4:5', frameUrl: null, slots: [{ ...newSlot([]), key: 'title', label: '제목', placeholder: '오늘의 메뉴', y: 0.08, size: 0.08, weight: 900 }], kinds: ['image', 'video'], active: true, order: 0 };

function slotErr(s: TemplateSlot, all: TemplateSlot[]) {
  if (!s.key.trim()) return '자리 이름을 적어 주세요';
  if (!/^[\w-]+$/.test(s.key)) return '자리 이름은 영문 · 숫자 · _ · - 만 써요';
  if (all.filter((x) => x.key === s.key).length > 1) return '자리 이름이 겹쳐요';
  return null;
}

function PostSheet({ edit, nextOrder, onClose }: { edit: PostTemplate | 'new' | null; nextOrder: number; onClose: () => void }) {
  const toast = useToast();
  const cur = edit && edit !== 'new' ? edit : null;
  const [v, setV] = useState<PostTemplateInput>(() => (cur ? structuredClone({ ...cur, id: undefined }) : { ...EMPTY, order: Math.min(999, nextOrder) }));
  const set = <K extends keyof PostTemplateInput>(k: K, x: PostTemplateInput[K]) => setV((o) => ({ ...o, [k]: x }));
  const setSlot = (i: number, p: Partial<TemplateSlot>) => setV((o) => ({ ...o, slots: o.slots.map((s, j) => (j === i ? { ...s, ...p } : s)) }));
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [confirm, setConfirm] = useState(false);

  // 틀 그림
  const [frame, setFrame] = useState<HTMLImageElement | null>(null);
  const [frameWarn, setFrameWarn] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  useEffect(() => {
    if (!v.frameUrl) {
      setFrame(null);
      return;
    }
    let live = true;
    loadImage(v.frameUrl)
      .then((img) => live && setFrame(img))
      .catch(() => live && (setFrame(null), setFrameWarn('틀 그림을 불러오지 못했어요. 다시 올려 주세요')));
    return () => {
      live = false;
    };
  }, [v.frameUrl]);
  const { w: RW, h: RH } = TEMPLATE_RATIOS[v.ratio];
  const sizeWarn = frame && (frame.naturalWidth !== RW || frame.naturalHeight !== RH) ? `올린 틀은 ${frame.naturalWidth} × ${frame.naturalHeight} 이에요. ${RW} × ${RH} 가 아니면 늘어나 보일 수 있어요` : null;

  // 미리보기 배경 · 글
  const [bg, setBg] = useState<{ img: HTMLImageElement; url: string } | null>(null);
  useEffect(
    () => () => {
      if (bg) URL.revokeObjectURL(bg.url);
    },
    [bg],
  );
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [store, setStore] = useState(SAMPLE_STORE);

  const pickFrame = async (f: File | undefined) => {
    if (!f) return;
    if (f.type !== 'image/png') {
      toast('틀은 투명 PNG 로 올려 주세요', { tone: 'bad' });
      return;
    }
    setUploading(true);
    setFrameWarn(null);
    try {
      const r = await api.upload(f);
      set('frameUrl', r.url);
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setUploading(false);
    }
  };

  const pickBg = (f: File | undefined) => {
    if (!f) return;
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => setBg({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      toast('사진을 열지 못했어요', { tone: 'bad' });
    };
    img.src = url;
  };

  const nameErr = !v.name.trim() ? '이름을 적어 주세요' : null;
  const kindErr = !v.kinds.length ? '사진 · 영상 중 하나는 골라 주세요' : null;
  const slotErrs = v.slots.map((s) => slotErr(s, v.slots));
  const invalid = !!(nameErr || kindErr || slotErrs.some(Boolean));

  const save = async () => {
    setTried(true);
    if (invalid) {
      toast(nameErr ?? kindErr ?? '글자 자리를 확인해 주세요', { tone: 'bad' });
      return;
    }
    setBusy(true);
    try {
      await api.savePostTemplate(cur?.id ?? null, {
        name: v.name.trim(),
        description: v.description.trim(),
        ratio: v.ratio,
        frameUrl: v.frameUrl || null,
        slots: v.slots.map((s) => ({ ...s, key: s.key.trim(), label: s.label.trim() || s.key.trim() })),
        kinds: v.kinds,
        active: v.active,
        order: Math.max(0, Math.min(999, Math.round(v.order) || 0)),
      });
      toast(cur ? '템플릿을 고쳤어요' : '템플릿을 추가했어요');
      invalidate('tpl:post');
      onClose();
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!cur) return;
    setBusy(true);
    try {
      await api.deletePostTemplate(cur.id);
      toast(`${cur.name} 템플릿을 지웠어요`);
      invalidate('tpl:post');
      onClose();
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };

  const preview = (
    <div className="flex flex-col gap-3">
      {/* 휴대폰에서는 작게 (아래 입력 칸이 가려지지 않게) */}
      <div className="mx-auto w-full max-w-[240px] lg:max-w-none">
        <Preview t={v} media={bg?.img} frame={frame} texts={texts} storeName={store} scale={0.35} boxes maxW={360} />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <Chip active={!bg} onClick={() => setBg(null)}>
          예시 배경
        </Chip>
        <label className={cn('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold', bg ? 'border-ink bg-ink text-card' : 'border-line bg-card text-ink-2 hover:border-line-strong')}>
          <ImagePlus className="size-3.5" /> 내 사진으로 보기
          <input type="file" accept="image/*" className="hidden" onChange={(e) => (pickBg(e.target.files?.[0]), (e.target.value = ''))} />
        </label>
      </div>
      <p className="text-center text-[11px] text-ink-3">점선은 글자 자리예요. 사진은 미리보기에만 쓰고 올리지 않아요</p>
      <div className="rounded-xl bg-muted p-3">
        <div className="mb-2 text-xs font-semibold text-ink-2">미리보기 글</div>
        <div className="flex flex-col gap-2">
          {v.slots.map((s) =>
            s.key === 'storeName' ? (
              <MiniRow key={s.key} label={s.label || s.key}>
                <Input className="h-9 text-sm" value={store} onChange={(e) => setStore(e.target.value)} placeholder="매장 이름" />
              </MiniRow>
            ) : (
              <MiniRow key={s.key} label={s.label || s.key}>
                <Input className="h-9 text-sm" value={texts[s.key] ?? ''} onChange={(e) => setTexts((o) => ({ ...o, [s.key]: e.target.value }))} placeholder={s.placeholder || '기본 글'} />
              </MiniRow>
            ),
          )}
          {!v.slots.length && <p className="text-xs text-ink-3">글자 자리가 없어요</p>}
        </div>
      </div>
    </div>
  );

  return (
    <Sheet
      open={!!edit}
      onClose={onClose}
      title={cur ? '게시글 템플릿 고치기' : '게시글 템플릿 추가'}
      size="lg"
      full
      className="lg:max-w-5xl!"
      footer={
        confirm ? (
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <p className="text-[13px] text-ink-2 lg:flex-1">지울까요? 사장님 앱 템플릿 목록에서 빠져요. 이미 올린 게시글은 그대로예요.</p>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1 lg:w-24" onClick={() => setConfirm(false)}>
                취소
              </Button>
              <Button variant="danger" className="flex-1 lg:w-24" loading={busy} onClick={remove}>
                지우기
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2 lg:justify-end">
            {cur && (
              <Button variant="ghost" onClick={() => setConfirm(true)}>
                <Trash2 className="size-4" /> 지우기
              </Button>
            )}
            <Button className="flex-1 lg:w-40 lg:flex-none" loading={busy} disabled={uploading} onClick={save}>
              {cur ? '저장' : '추가'}
            </Button>
          </div>
        )
      }
    >
      <div className="grid gap-6 pt-1 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="이름" error={tried ? nameErr : null}>
              <Input value={v.name} maxLength={30} onChange={(e) => set('name', e.target.value)} placeholder="오늘의 메뉴" />
            </Field>
            <Field label="한 줄 설명">
              <Input value={v.description} maxLength={100} onChange={(e) => set('description', e.target.value)} placeholder="큰 제목 + 아래 매장 이름 띠" />
            </Field>
          </div>

          <Field label="비율">
            <Segmented className="w-full" value={v.ratio} onChange={(r) => set('ratio', r)} options={RATIOS.map((r) => ({ value: r, label: r }))} />
            <span className="mt-1.5 block text-xs text-ink-3">{TEMPLATE_RATIOS[v.ratio].label}</span>
          </Field>

          <div>
            <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">틀 그림 (선택)</span>
            <div className="flex items-center gap-3 rounded-xl border border-line p-3">
              <div
                className="grid h-20 shrink-0 place-items-center overflow-hidden rounded-lg bg-[conic-gradient(#eee_25%,#fff_0_50%,#eee_0_75%,#fff_0)] bg-[length:12px_12px]"
                style={{ aspectRatio: `${RW} / ${RH}` }}
              >
                {frame ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={frame.src} alt="틀" className="size-full object-fill" />
                ) : (
                  <ImagePlus className="size-5 text-ink-3" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs leading-relaxed text-ink-3">
                  가운데가 비어 있는 투명 PNG, {RW} × {RH} 로 올려 주세요. 사진 · 영상 위에 그대로 덮여요.
                </p>
                {(sizeWarn || frameWarn) && <p className="mt-1 text-xs text-warn">{frameWarn ?? sizeWarn}</p>}
                <div className="mt-2 flex gap-1.5">
                  <label className={cn('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand-soft px-3 text-[13px] font-semibold text-brand-ink', uploading && 'pointer-events-none opacity-50')}>
                    <Upload className="size-3.5" /> {uploading ? '올리는 중…' : v.frameUrl ? '바꾸기' : '올리기'}
                    <input type="file" accept="image/png" className="hidden" onChange={(e) => (void pickFrame(e.target.files?.[0]), (e.target.value = ''))} />
                  </label>
                  {v.frameUrl && (
                    <Button size="sm" variant="ghost" onClick={() => (set('frameUrl', null), setFrameWarn(null))}>
                      <X className="size-3.5" /> 지우기
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">쓸 수 있는 곳</span>
            <div className="flex gap-1.5">
              {(['image', 'video'] as const).map((k) => (
                <Chip key={k} active={v.kinds.includes(k)} onClick={() => set('kinds', v.kinds.includes(k) ? v.kinds.filter((x) => x !== k) : [...v.kinds, k].sort() as PostTemplateInput['kinds'])}>
                  {KIND_LABEL[k]}
                </Chip>
              ))}
            </div>
            {tried && kindErr && <span className="mt-1.5 block text-xs text-bad">{kindErr}</span>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-3">
              <span>
                <span className="block text-sm font-semibold">켜기</span>
                <span className="block text-xs text-ink-3">꺼 두면 사장님 앱에 안 보여요</span>
              </span>
              <Switch checked={v.active} onChange={(x) => set('active', x)} label="켜기" />
            </label>
            <Field label="순서" hint="작은 숫자가 먼저 보여요">
              <Input type="number" min={0} max={999} inputMode="numeric" value={v.order} onChange={(e) => set('order', Number(e.target.value))} className="h-11" />
            </Field>
          </div>

          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-ink-2">글자 자리 {v.slots.length}/8</span>
              <div className="flex gap-1.5">
                {!v.slots.some((s) => s.key === 'storeName') && (
                  <Button size="sm" variant="soft" disabled={v.slots.length >= 8} onClick={() => set('slots', [...v.slots, { ...STORE_SLOT }])}>
                    <Store className="size-3.5" /> 매장 이름 자리
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={v.slots.length >= 8} onClick={() => set('slots', [...v.slots, newSlot(v.slots.map((s) => s.key))])}>
                  <Plus className="size-3.5" /> 자리 추가
                </Button>
              </div>
            </div>
            <p className="mb-3 text-xs text-ink-3">
              자리 이름을 <code className="rounded bg-muted px-1">storeName</code> 으로 하면 매장 이름이 저절로 들어가요. 다른 자리는 사장님이 글을 고칠 수 있어요.
            </p>
            <div className="flex flex-col gap-3">
              {v.slots.map((s, i) => (
                <SlotEditor
                  key={i}
                  s={s}
                  err={tried ? slotErrs[i] : slotErrs[i] === '자리 이름이 겹쳐요' ? slotErrs[i] : null}
                  onChange={(p) => setSlot(i, p)}
                  onRemove={() => set('slots', v.slots.filter((_, j) => j !== i))}
                />
              ))}
              {!v.slots.length && <p className="rounded-xl border border-dashed border-line py-6 text-center text-xs text-ink-3">글자 자리가 없어요. 틀 그림만 덮여요</p>}
            </div>
          </section>
        </div>

        {/* 휴대폰: 미리보기가 위 · 넓은 화면: 오른쪽에 붙어 있음 */}
        <div className="order-first lg:order-none">
          <div className="lg:sticky lg:top-0">{preview}</div>
        </div>
      </div>
    </Sheet>
  );
}

function MiniRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center gap-2">
      <span className="w-16 shrink-0 truncate text-xs text-ink-3">{label}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

/** 0~1 비율을 % 로 보여 주는 밀대 + 숫자 */
function Pct({ label, value, onChange, min = 0, max = 100, step = 1 }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) {
  const pct = Math.round(value * 1000) / 10;
  return (
    <label className="block min-w-0">
      <span className="mb-1 flex items-center justify-between text-xs text-ink-3">
        {label}
        <span className="flex items-center gap-0.5">
          <input
            type="number"
            min={min}
            max={max}
            step={step}
            value={pct}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)) / 100);
            }}
            className="tabular w-12 rounded-md border border-line bg-card px-1 py-0.5 text-right text-xs text-ink outline-none focus:border-brand"
          />
          %
        </span>
      </span>
      <input type="range" min={min} max={max} step={step} value={pct} onChange={(e) => onChange(Number(e.target.value) / 100)} className="w-full accent-[var(--c-brand,#5b4cf0)]" />
    </label>
  );
}

function ColorInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const six = /^#[0-9a-f]{6}/i.exec(value)?.[0] ?? '#ffffff';
  return (
    <span className="flex items-center gap-1.5">
      <input type="color" aria-label={label} value={six} onChange={(e) => onChange(e.target.value + value.slice(7))} className="size-9 shrink-0 cursor-pointer rounded-lg border border-line bg-card p-0.5" />
      <Input className="h-9 font-mono text-xs" value={value} maxLength={9} onChange={(e) => onChange(e.target.value)} placeholder="#ffffff" />
    </span>
  );
}

function SlotEditor({ s, err, onChange, onRemove }: { s: TemplateSlot; err: string | null; onChange: (p: Partial<TemplateSlot>) => void; onRemove: () => void }) {
  const hexOk = (c: string) => /^#[0-9a-f]{3,8}$/i.test(c);
  return (
    <div className="rounded-xl border border-line bg-card p-3">
      <div className="mb-3 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {s.label || s.key}
          {s.key === 'storeName' && <span className="ml-1.5 text-xs font-medium text-brand">매장 이름 자동</span>}
        </span>
        <Button size="sm" variant="ghost" onClick={onRemove} aria-label="자리 빼기">
          <Trash2 className="size-3.5" /> 빼기
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Field label={<span className="text-xs">자리 이름 (영문)</span>} error={err}>
          <Input className="h-9 font-mono text-sm" value={s.key} maxLength={30} onChange={(e) => onChange({ key: e.target.value.replace(/\s/g, '') })} placeholder="title" />
        </Field>
        <Field label={<span className="text-xs">사장님께 보일 이름</span>}>
          <Input className="h-9 text-sm" value={s.label} maxLength={30} onChange={(e) => onChange({ label: e.target.value })} placeholder="제목" />
        </Field>
        <Field label={<span className="text-xs">기본 글</span>} className="col-span-2 sm:col-span-1">
          <Input className="h-9 text-sm" value={s.placeholder} maxLength={80} onChange={(e) => onChange({ placeholder: e.target.value })} placeholder={s.key === 'storeName' ? '매장 이름' : '오늘의 메뉴'} />
        </Field>
        <Field label={<span className="text-xs">최대 글자 수</span>}>
          <Input className="h-9 text-sm" type="number" min={1} max={80} value={s.maxLength} onChange={(e) => onChange({ maxLength: Math.max(1, Math.min(80, Math.round(Number(e.target.value)) || 1)) })} />
        </Field>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <Pct label="왼쪽에서" value={s.x} onChange={(x) => onChange({ x })} />
        <Pct label="위에서" value={s.y} onChange={(y) => onChange({ y })} />
        <Pct label="너비" value={s.w} min={5} onChange={(w) => onChange({ w })} />
        <Pct label="글자 크기" value={s.size} min={1} max={30} step={0.5} onChange={(size) => onChange({ size })} />
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <span className="mb-1 block text-xs text-ink-3">글자 색</span>
          <ColorInput label="글자 색" value={s.color} onChange={(color) => onChange({ color })} />
          {!hexOk(s.color) && <span className="mt-1 block text-xs text-warn">#ffffff 처럼 적어 주세요 (아니면 흰색으로 저장돼요)</span>}
        </div>
        <div>
          <span className="mb-1 flex items-center justify-between text-xs text-ink-3">
            글 뒤 띠
            <Switch checked={s.background != null} onChange={(on) => onChange({ background: on ? '#000000' : null })} label="글 뒤 띠" />
          </span>
          {s.background != null ? (
            <ColorInput label="띠 색" value={s.background} onChange={(background) => onChange({ background })} />
          ) : (
            <p className="py-2 text-xs text-ink-3">띠 없이 글자에 그림자만 넣어요</p>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-3">
        <div>
          <span className="mb-1 block text-xs text-ink-3">줄 맞춤</span>
          <Segmented
            size="sm"
            value={s.align}
            onChange={(align) => onChange({ align })}
            options={[
              { value: 'left', label: '왼쪽' },
              { value: 'center', label: '가운데' },
              { value: 'right', label: '오른쪽' },
            ]}
          />
        </div>
        <div>
          <span className="mb-1 block text-xs text-ink-3">굵기</span>
          <Segmented
            size="sm"
            value={String(s.weight) as '400' | '700' | '900'}
            onChange={(x) => onChange({ weight: Number(x) as 400 | 700 | 900 })}
            options={[
              { value: '400', label: '보통' },
              { value: '700', label: '굵게' },
              { value: '900', label: '아주 굵게' },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
