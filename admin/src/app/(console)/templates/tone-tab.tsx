'use client';

import { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { ToneTemplate } from '@lite/shared';
import { Badge, Button, Field, Input, Sheet, Skeleton, Switch, Textarea, useToast } from '@lite/ui';
import { DataTable } from '@/components/shell';
import { api, type ToneTemplateInput } from '@/lib/api';
import { invalidate } from '@/lib/query';

const EMPTY: ToneTemplateInput = { name: '', description: '', guide: '', samples: [''], emoji: true, active: true, order: 0 };

export function ToneTab({ list, error, adding }: { list?: ToneTemplate[]; error?: Error; adding: number }) {
  const [edit, setEdit] = useState<ToneTemplate | 'new' | null>(null);
  useEffect(() => {
    if (adding > 0) setEdit('new');
  }, [adding]);

  if (error && !list) return <div className="rounded-2xl border border-line bg-card py-14 text-center text-sm text-bad">{error.message}</div>;
  return (
    <>
      {!list ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : (
        <DataTable
          rows={list}
          rowKey={(t) => t.id}
          onRow={setEdit}
          empty="말투 템플릿이 없어요. 오른쪽 위에서 추가해 주세요"
          cols={[
            {
              label: '이름',
              cell: (t) => (
                <div>
                  <div className="font-semibold">{t.name}</div>
                  {t.description && <div className="text-xs text-ink-3">{t.description}</div>}
                </div>
              ),
            },
            { label: '말투 지침', cell: (t) => <p className="line-clamp-2 max-w-md text-xs text-ink-2">{t.guide}</p>, className: 'hidden xl:table-cell' },
            { label: '예시', cell: (t) => <span className="tabular text-ink-2">{t.samples.length}개</span> },
            { label: '이모지', cell: (t) => <Badge tone={t.emoji ? 'brand' : 'neutral'}>{t.emoji ? '씀' : '안 씀'}</Badge> },
            { label: '상태', cell: (t) => <Badge tone={t.active ? 'ok' : 'neutral'} dot>{t.active ? '켜짐' : '꺼짐'}</Badge> },
            { label: '순서', cell: (t) => t.order, align: 'right' },
          ]}
          mobile={(t) => (
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold">{t.name}</div>
                {t.description && <div className="text-xs text-ink-3">{t.description}</div>}
                <div className="mt-1 text-xs text-ink-3">
                  순서 {t.order} · 예시 {t.samples.length}개 · 이모지 {t.emoji ? '씀' : '안 씀'}
                </div>
              </div>
              <Badge tone={t.active ? 'ok' : 'neutral'} dot>
                {t.active ? '켜짐' : '꺼짐'}
              </Badge>
            </div>
          )}
        />
      )}
      <ToneSheet key={edit === 'new' ? `new${adding}` : (edit?.id ?? 'none')} edit={edit} nextOrder={Math.max(0, ...(list ?? []).map((t) => t.order)) + 1} onClose={() => setEdit(null)} />
    </>
  );
}

function ToneSheet({ edit, nextOrder, onClose }: { edit: ToneTemplate | 'new' | null; nextOrder: number; onClose: () => void }) {
  const toast = useToast();
  const cur = edit && edit !== 'new' ? edit : null;
  const [v, setV] = useState<ToneTemplateInput>(() =>
    cur
      ? { name: cur.name, description: cur.description, guide: cur.guide, samples: cur.samples.length ? cur.samples : [''], emoji: cur.emoji, active: cur.active, order: cur.order }
      : { ...EMPTY, order: Math.min(999, nextOrder) },
  );
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const set = <K extends keyof ToneTemplateInput>(k: K, x: ToneTemplateInput[K]) => setV((o) => ({ ...o, [k]: x }));

  const nameErr = !v.name.trim() ? '이름을 적어 주세요' : v.name.trim().length > 30 ? '30자까지 쓸 수 있어요' : null;
  const guideErr = v.guide.trim().length < 5 ? '5자 이상 적어 주세요' : null;
  const [tried, setTried] = useState(false);

  const save = async () => {
    setTried(true);
    if (nameErr || guideErr) return;
    setBusy(true);
    try {
      await api.saveToneTemplate(cur?.id ?? null, {
        ...v,
        name: v.name.trim(),
        description: v.description.trim(),
        guide: v.guide.trim(),
        samples: v.samples.map((s) => s.trim()).filter(Boolean),
        order: Math.max(0, Math.min(999, Math.round(v.order) || 0)),
      });
      toast(cur ? '말투를 고쳤어요' : '말투를 추가했어요');
      invalidate('tpl:tone');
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
      await api.deleteToneTemplate(cur.id);
      toast(`${cur.name} 말투를 지웠어요`);
      invalidate('tpl:tone');
      onClose();
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={!!edit}
      onClose={onClose}
      title={cur ? '말투 고치기' : '말투 추가'}
      size="lg"
      footer={
        confirm ? (
          <div className="flex flex-col gap-2">
            <p className="text-[13px] text-ink-2">지울까요? 이 말투를 쓰던 매장은 기본 말투로 돌아가요.</p>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => setConfirm(false)}>
                취소
              </Button>
              <Button variant="danger" className="flex-1" loading={busy} onClick={remove}>
                지우기
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            {cur && (
              <Button variant="ghost" onClick={() => setConfirm(true)} aria-label="지우기">
                <Trash2 className="size-4" /> 지우기
              </Button>
            )}
            <Button className="flex-1" loading={busy} onClick={save}>
              {cur ? '저장' : '추가'}
            </Button>
          </div>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="이름" error={tried ? nameErr : null} hint="사장님 앱에 그대로 보여요. 30자까지">
          <Input value={v.name} maxLength={30} onChange={(e) => set('name', e.target.value)} placeholder="다정한 사장님" />
        </Field>
        <Field label="한 줄 설명" hint="이름 아래 작게 보여요. 100자까지">
          <Input value={v.description} maxLength={100} onChange={(e) => set('description', e.target.value)} placeholder="따뜻하고 친근하게" />
        </Field>
        <Field
          label="말투 지침"
          error={tried ? guideErr : null}
          hint={`AI 에게 그대로 주는 설명이에요. 어떤 느낌으로, 몇 문장으로, 무엇을 꼭 넣고 빼는지 적어 주세요. ${v.guide.length}/1000`}
        >
          <Textarea
            rows={5}
            maxLength={1000}
            value={v.guide}
            onChange={(e) => set('guide', e.target.value)}
            placeholder="단골에게 말하듯 따뜻하고 친근하게 쓴다. 손님이 말한 메뉴를 하나 짚어 고마움을 전하고, 다시 오시라는 말로 마무리한다. 2~4문장."
          />
        </Field>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[13px] font-semibold text-ink-2">예시 글 (5개까지)</span>
            <Button size="sm" variant="ghost" disabled={v.samples.length >= 5} onClick={() => set('samples', [...v.samples, ''])}>
              <Plus className="size-3.5" /> 예시 추가
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            {v.samples.map((s, i) => (
              <div key={i} className="flex items-start gap-2">
                <Textarea
                  rows={2}
                  maxLength={300}
                  className="text-sm"
                  value={s}
                  onChange={(e) => set('samples', v.samples.map((x, j) => (j === i ? e.target.value : x)))}
                  placeholder="맛있게 드셔 주셔서 감사해요! 다음에도 정성껏 준비할게요 :)"
                />
                <Button size="icon" variant="ghost" aria-label="예시 빼기" onClick={() => set('samples', v.samples.filter((_, j) => j !== i))}>
                  <X className="size-4" />
                </Button>
              </div>
            ))}
            {!v.samples.length && <p className="text-xs text-ink-3">예시가 없어도 돼요. 있으면 AI 가 말투를 더 잘 따라 해요.</p>}
          </div>
        </div>

        <div className="flex flex-col divide-y divide-line rounded-xl border border-line">
          <label className="flex items-center justify-between gap-3 px-4 py-3">
            <span>
              <span className="block text-sm font-semibold">이모지 쓰기</span>
              <span className="block text-xs text-ink-3">끄면 AI 가 이모티콘을 넣지 않아요</span>
            </span>
            <Switch checked={v.emoji} onChange={(x) => set('emoji', x)} label="이모지 쓰기" />
          </label>
          <label className="flex items-center justify-between gap-3 px-4 py-3">
            <span>
              <span className="block text-sm font-semibold">켜기</span>
              <span className="block text-xs text-ink-3">꺼 두면 사장님 앱 목록에 안 보여요</span>
            </span>
            <Switch checked={v.active} onChange={(x) => set('active', x)} label="켜기" />
          </label>
        </div>

        <Field label="순서" hint="작은 숫자가 먼저 보여요 (0~999)">
          <Input type="number" min={0} max={999} inputMode="numeric" value={v.order} onChange={(e) => set('order', Number(e.target.value))} className="w-32" />
        </Field>
      </div>
    </Sheet>
  );
}
