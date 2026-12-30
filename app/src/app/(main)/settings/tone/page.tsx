'use client';

import { AUTO_REPLY_CHANNELS, AUTO_REPLY_TIMING, CHANNELS, planOf, type AutoReplyChannel, type ToneSettings } from '@lite/shared';
import { ChannelIcon, ChevronRight, Pick, Select, Badge, Button, Card, Chip, Field, Input, Switch, Textarea, useToast, Plus, X } from '@lite/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { useApp } from '@/lib/app-context';
import { invalidate, useQuery } from '@/lib/query';

const STYLES: { value: ToneSettings['style']; label: string; sample: string }[] = [
  { value: 'friendly', label: '다정하게', sample: '찾아주셔서 감사해요! 다음에 오시면 더 맛있게 준비해 둘게요 😊' },
  { value: 'polite', label: '정중하게', sample: '소중한 후기 남겨 주셔서 진심으로 감사드립니다. 더 좋은 맛으로 보답하겠습니다.' },
  { value: 'cheerful', label: '발랄하게', sample: '와 감사합니다!! 🙌 또 놀러 오세요~ 기다릴게요!' },
  { value: 'calm', label: '담백하게', sample: '감사합니다. 늘 같은 맛으로 기다리겠습니다.' },
];

/** 답글에 넣지 않을 말: 30개까지, 자주 넣는 예 */
const MAX_BANNED = 30;
const BAN_SUGGEST = ['서비스', '할인', '무료', '환불', '최고'];

/** 자동 답글 줄마다: 이 연결에서 다는 것 (리뷰 · 댓글) */
const isComment = (ch: AutoReplyChannel) => ch === 'ig' || ch === 'th';

export default function TonePage() {
  const { store, me } = useApp();
  const toast = useToast();
  const [t, setT] = useState<ToneSettings | null>(null);
  const [newSample, setNewSample] = useState('');
  const [newBan, setNewBan] = useState('');
  const [saving, setSaving] = useState(false);
  const tpls = useQuery('tone-templates', () => api.toneTemplates());
  const canAuto = planOf(me?.subscription?.plan).autoReply;
  const conns = useQuery(store ? `conns:${store.id}` : null, () => api.connections(store!.id));
  // 연결된 곳만 (자동 답글을 달 수 있는 곳, 화면 순서는 AUTO_REPLY_CHANNELS)
  const linked = AUTO_REPLY_CHANNELS.filter((ch) => conns.data?.some((c) => c.channel === ch && c.status !== 'none'));

  useEffect(() => {
    if (store) setT(structuredClone(store.tone));
  }, [store]);

  if (!t || !store) return null;
  const set = (p: Partial<ToneSettings>) => setT({ ...t, ...p });
  // 넣지 않을 말: 같은 말은 한 번만, 30개까지 (서버도 30개까지 받는다)
  const addBan = (w: string) => {
    const v = w.trim();
    if (!v || t.bannedWords.length >= MAX_BANNED) return;
    if (!t.bannedWords.includes(v)) set({ bannedWords: [...t.bannedWords, v] });
    setNewBan('');
  };
  // 대상 고르기: 켜 둔 연결 중 리뷰 · 댓글이 있을 때만
  const hasReview = linked.some((ch) => !isComment(ch) && t.autoReplies[ch].enabled);
  const hasComment = linked.some((ch) => isComment(ch) && t.autoReplies[ch].enabled);

  async function save() {
    setSaving(true);
    try {
      await api.updateStore(store!.id, { tone: t! });
      invalidate('stores');
      toast('저장했어요. 다음 초안부터 반영돼요', { tone: 'ok' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-2xl lg:mx-auto">
      <PageHeader title="답글 말투" sub="더비서가 사장님처럼 쓰도록 알려 주세요" back="/settings" />
      <div className="flex flex-col lg:gap-5">
        <Card first>
          <h2 className="text-lg font-semibold">말투 고르기</h2>
          <p className="mt-1 text-label text-ink-2">고른 말투로 리뷰 · 댓글 답글을 써요.</p>
          {tpls.data?.length ? (
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {tpls.data.map((tp) => {
                const on = t.templateId === tp.id;
                return (
                  <Pick key={tp.id} on={on} onClick={() => set({ templateId: tp.id })} className="p-4">
                    <span className="flex items-center gap-2 pr-6 text-base font-medium">
                      {tp.name}
                      {tp.emoji && <span className="text-xs font-normal text-ink-2">이모지 씀</span>}
                    </span>
                    <span className="mt-0.5 block text-label text-ink-2">{tp.description}</span>
                    {tp.samples[0] && <span className="mt-3 line-clamp-2 block text-sm">“{tp.samples[0]}”</span>}
                  </Pick>
                );
              })}
            </div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2">
                {STYLES.map((s) => (
                  <Pick key={s.value} on={t.style === s.value} onClick={() => set({ style: s.value, templateId: null })} className="p-4">
                    <span className="block pr-6 text-base font-medium">{s.label}</span>
                    <span className="mt-1 line-clamp-2 block text-label text-ink-2">{s.sample}</span>
                  </Pick>
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between">
                <span className="text-base font-medium">이모지 쓰기</span>
                <Switch checked={t.emoji} onChange={(v) => set({ emoji: v })} label="이모지" />
              </div>
            </>
          )}
        </Card>

        <Card>
          <h2 className="text-lg font-semibold">내가 쓴 답글 예시</h2>
          <p className="mt-1 text-label text-ink-2">직접 단 답글을 2~3개 넣으면 가장 비슷하게 써요.</p>
          <div className="mt-4 flex flex-col gap-2">
            {t.samples.map((s, i) => (
              <div key={i} className="flex items-start gap-2 rounded-xl bg-block-hi p-4 text-sm lg:bg-card">
                <span className="min-w-0 flex-1">{s}</span>
                <button onClick={() => set({ samples: t.samples.filter((_, k) => k !== i) })} className="relative shrink-0 text-ink-2 after:absolute after:-inset-3 hover:text-ink" aria-label="빼기">
                  <X className="size-5" />
                </button>
              </div>
            ))}
            <Textarea aria-label="새 답글 예시" rows={3} value={newSample} onChange={(e) => setNewSample(e.target.value)} placeholder="예: 늘 찾아주셔서 감사합니다! 다음엔 계란말이 서비스 드릴게요 ㅎㅎ" />
            <Button variant="secondary" disabled={!newSample.trim()} onClick={() => (set({ samples: [...t.samples, newSample.trim()] }), setNewSample(''))}>
              <Plus className="size-5" /> 예시 추가
            </Button>
          </div>
        </Card>

        <Card>
          <Field label="맺음말" hint="답글 끝에 붙여요. 비우면 붙이지 않아요.">
            <Input value={t.signature} onChange={(e) => set({ signature: e.target.value })} placeholder="- 온기식당 사장 드림" />
          </Field>
          <div className="mt-6">
            <span className="block text-label font-medium text-ink-2">답글에 넣지 않을 말</span>
            <p className="mt-1 text-label text-ink-2">더비서가 답글 · 게시글을 쓸 때 여기 넣은 말은 빼고 써요. 약속하기 어려운 말이나 다른 가게 이름을 넣어 두세요.</p>
            <div className="mt-3 flex gap-2">
              <Input
                aria-label="넣지 않을 말"
                value={newBan}
                maxLength={20}
                onChange={(e) => setNewBan(e.target.value)}
                placeholder="예: 서비스"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    addBan(newBan);
                  }
                }}
              />
              <Button size="lg" variant="secondary" className="shrink-0" disabled={!newBan.trim() || t.bannedWords.length >= MAX_BANNED} onClick={() => addBan(newBan)}>
                넣기
              </Button>
            </div>
            {t.bannedWords.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {t.bannedWords.map((w) => (
                  <Chip key={w} onClick={() => set({ bannedWords: t.bannedWords.filter((x) => x !== w) })} aria-label={`${w} 빼기`}>
                    {w} <X className="size-4 text-ink-2" />
                  </Chip>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-label text-ink-2">아직 넣은 말이 없어요. 아래 예시를 누르면 바로 들어가요.</p>
            )}
            {BAN_SUGGEST.some((w) => !t.bannedWords.includes(w)) && (
              <div className="mt-2 flex flex-wrap gap-2">
                {BAN_SUGGEST.filter((w) => !t.bannedWords.includes(w)).map((w) => (
                  <Chip key={w} onClick={() => addBan(w)} aria-label={`${w} 넣기`}>
                    <Plus className="size-4 text-ink-2" /> {w}
                  </Chip>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card>
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            자동 답글 {!canAuto && <Badge>결제 후</Badge>}
          </h2>
          <p className="mt-1 text-label text-ink-2">
            연결한 곳마다 켜고 꺼요. 켠 뒤에 들어온 리뷰 · 댓글부터 고른 말투로 달아요. 불만 · 아쉬운 리뷰와 질문 댓글은 리뷰함에 남겨 두면 사장님이 확인한 뒤 등록해요.
          </p>
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-block-hi p-4 text-sm lg:bg-card">
            <dt className="text-ink-2">가져오기</dt>
            <dd>{AUTO_REPLY_TIMING.collectMin / 60}시간마다 (네이버 · 배달앱 · 인스타 · 스레드 모두)</dd>
            <dt className="text-ink-2">답글 달기</dt>
            <dd>
              가져오고 {AUTO_REPLY_TIMING.replyAfterMin}분 뒤, {AUTO_REPLY_TIMING.checkEveryMin}분마다 확인할 때
            </dd>
            <dt className="text-ink-2">실제로 달리는 때</dt>
            <dd>
              리뷰 · 댓글이 쓰이고 {AUTO_REPLY_TIMING.collectMin / 60}시간 ~ {AUTO_REPLY_TIMING.collectMin / 60}시간{' '}
              {AUTO_REPLY_TIMING.replyAfterMin + AUTO_REPLY_TIMING.checkEveryMin}분 뒤쯤
            </dd>
            <dt className="text-ink-2">늦은 댓글</dt>
            <dd>가져오고 {AUTO_REPLY_TIMING.commentLateHours}시간 넘게 지난 댓글에는 달지 않아요</dd>
          </dl>
          {!canAuto && (
            <Link href="/settings/plan" className="mt-2 inline-flex h-11 items-center gap-1 text-sm font-medium lg:h-8">
              요금제 보기 <ChevronRight className="size-4" />
            </Link>
          )}
          {conns.data && !linked.length ? (
            <Link href="/settings/connections" className="mt-4 flex h-12 items-center justify-between rounded-xl bg-block-hi px-4 text-sm font-medium lg:bg-card">
              아직 연결한 곳이 없어요. 연결하러 가기 <ChevronRight className="size-4" />
            </Link>
          ) : (
            <ul className="mt-4 flex flex-col divide-y divide-line">
              {linked.map((ch) => (
                <li key={ch} className="flex items-center gap-3 py-3">
                  <ChannelIcon channel={ch} size={28} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-medium">{CHANNELS[ch].label}</span>
                    <span className="block text-label text-ink-2">{isComment(ch) ? '댓글에 달아요' : '리뷰에 달아요'}</span>
                  </span>
                  <Switch
                    checked={t.autoReplies[ch].enabled}
                    disabled={!canAuto}
                    onChange={(v) => set({ autoReplies: { ...t.autoReplies, [ch]: { ...t.autoReplies[ch], enabled: v } } })}
                    label={`${CHANNELS[ch].short} 자동 답글`}
                  />
                </li>
              ))}
            </ul>
          )}
          {(hasReview || hasComment) && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {hasReview && (
                <Field label="리뷰는 어디에 달까요">
                  <Select value={t.autoReply.minRating} onChange={(e) => set({ autoReply: { ...t.autoReply, minRating: Number(e.target.value) } })}>
                    <option value={5}>좋은 리뷰 중 5점만</option>
                    <option value={4}>좋은 리뷰 중 4점 이상</option>
                    <option value={1}>좋은 리뷰 모두 (별점 상관없이)</option>
                  </Select>
                </Field>
              )}
              {hasComment && (
                <Field label="댓글은 어디에 달까요">
                  <Select
                    value={t.autoReply.commentTarget}
                    onChange={(e) => set({ autoReply: { ...t.autoReply, commentTarget: e.target.value === 'pos' ? 'pos' : 'all' } })}
                  >
                    <option value="all">질문 빼고 모든 댓글</option>
                    <option value="pos">좋은 댓글만</option>
                  </Select>
                </Field>
              )}
            </div>
          )}
        </Card>

        <div className="sticky bottom-[calc(76px+var(--lite-safe-bottom,env(safe-area-inset-bottom,0px)))] z-20 -mx-4 bg-canvas px-4 py-3 lg:static lg:m-0 lg:p-0">
          <Button block size="lg" onClick={save} loading={saving}>
            저장
          </Button>
        </div>
      </div>
    </div>
  );
}
