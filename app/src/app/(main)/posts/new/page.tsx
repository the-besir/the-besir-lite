'use client';

import { POST_CHANNEL_LABEL, type AiJobState, type CaptionDraft, type PostChannel } from '@lite/shared';
import { Avatar, Button, Card, Chip, Input, Textarea, cn, useToast } from '@lite/ui';
import { Bookmark, Check, Heart, ImagePlus, Loader2, MessageCircle, Send, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import { PageHeader } from '@/components/shell';
import { api, waitJob } from '@/lib/api';
import { useApp } from '@/lib/app-context';
import { invalidate, useQuery } from '@/lib/query';

export default function NewPostPage() {
  return (
    <Suspense>
      <Composer />
    </Suspense>
  );
}

const IDEAS = ['오늘의 메뉴', '신메뉴 출시', '이번 주 이벤트', '영업시간 안내', '단골 감사 인사', '비 오는 날 추천'];
const CHANNELS: { key: PostChannel; needs: 'ig' | 'th'; hint: string }[] = [
  { key: 'ig', needs: 'ig', hint: '사진 · 4:5' },
  { key: 'reel', needs: 'ig', hint: '동영상' },
  { key: 'story', needs: 'ig', hint: '24시간' },
  { key: 'th', needs: 'th', hint: '글 + 사진' },
];

function Step({ n, title, children, done }: { n: number; title: string; children: React.ReactNode; done?: boolean }) {
  return (
    <section className="rounded-2xl bg-card p-5 shadow-card">
      <h3 className="mb-3.5 flex items-center gap-2.5 text-[15px] font-bold">
        <span className={cn('flex size-6 items-center justify-center rounded-full text-xs font-bold', done ? 'bg-brand text-white' : 'bg-muted text-ink-2')}>{done ? <Check className="size-3.5" strokeWidth={3} /> : n}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Composer() {
  const { storeId, store } = useApp();
  const router = useRouter();
  const sp = useSearchParams();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [media, setMedia] = useState<{ url: string; kind: 'image' | 'video' }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [memo, setMemo] = useState(sp.get('memo') ?? '');
  const [channels, setChannels] = useState<PostChannel[]>(['ig']);
  const [drafts, setDrafts] = useState<CaptionDraft[] | null>(null);
  const [writing, setWriting] = useState(false);
  const [pick, setPick] = useState(0);
  const [caption, setCaption] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [at, setAt] = useState(() => {
    const d = new Date(Date.now() + 86_400_000);
    d.setHours(11, 30, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [saving, setSaving] = useState(false);

  const conns = useQuery(storeId ? `conns:${storeId}` : null, () => api.connections(storeId!));
  const connected = (k: 'ig' | 'th') => conns.data?.find((c) => c.channel === k)?.status === 'connected';

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    try {
      const up = await Promise.all([...files].slice(0, 10 - media.length).map((f) => api.upload(f)));
      setMedia((m) => [...m, ...up]);
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setUploading(false);
    }
  }

  async function write() {
    setWriting(true);
    setDrafts(null);
    try {
      const first = await api.captions(storeId!, { memo, media: media.map((m) => m.url), channels });
      const r = await waitJob(first as AiJobState<CaptionDraft[]>);
      if (r.status === 'done' && r.result) {
        setDrafts(r.result);
        choose(r.result, 0);
      } else toast('AI 가 바빠요. 준비되면 알림으로 알려 드릴게요');
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setWriting(false);
    }
  }

  function choose(list: CaptionDraft[], i: number) {
    setPick(i);
    setCaption(list[i].caption);
    setTags(list[i].hashtags);
  }

  async function submit() {
    setSaving(true);
    try {
      await api.createPost(storeId!, { memo, caption, hashtags: tags, media, channels, scheduledAt: when === 'later' ? new Date(at).toISOString() : null });
      invalidate(`posts:${storeId}`);
      toast(when === 'later' ? '예약했어요' : '올리는 중이에요. 1분 안에 게시돼요', { tone: 'ok' });
      router.push('/posts');
    } catch (e) {
      toast((e as Error).message, { tone: 'bad' });
    } finally {
      setSaving(false);
    }
  }

  const canWrite = memo.trim().length > 0 || media.length > 0;
  const canSubmit = caption.trim().length > 0 && channels.length > 0 && media.length > 0;

  return (
    <div>
      <PageHeader title="AI 게시글 만들기" sub="사진과 한 줄 메모면 AI 가 캡션을 3가지로 써요" back="/posts" />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px] lg:gap-8">
        <div className="flex flex-col gap-4">
          <Step n={1} title="사진 · 영상" done={media.length > 0}>
            <div className="scrollbar-none -mx-5 flex gap-2 overflow-x-auto px-5">
              {media.map((m, i) => (
                <div key={m.url} className="relative size-24 shrink-0 overflow-hidden rounded-xl bg-muted">
                  {m.kind === 'video' ? <video src={m.url} className="size-full object-cover" muted /> : <img src={m.url} alt="" className="size-full object-cover" />}
                  <button onClick={() => setMedia((v) => v.filter((_, k) => k !== i))} className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-black/55 text-white" aria-label="빼기">
                    <X className="size-3.5" />
                  </button>
                  {i === 0 && <span className="absolute bottom-1 left-1 rounded bg-black/55 px-1.5 text-[10px] font-semibold text-white">대표</span>}
                </div>
              ))}
              {media.length < 10 && (
                <button onClick={() => fileRef.current?.click()} className="flex size-24 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-line-strong text-ink-3 hover:border-brand hover:text-brand">
                  {uploading ? <Loader2 className="size-6 animate-spin" /> : <ImagePlus className="size-6" />}
                  <span className="text-xs font-semibold">{media.length}/10</span>
                </button>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => onFiles(e.target.files)} />
          </Step>

          <Step n={2} title="무엇에 대한 글인가요?" done={memo.trim().length > 0}>
            <Input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="예: 신메뉴 매운 갈비찜, 이번 주 금요일까지 10% 할인" />
            <div className="scrollbar-none -mx-5 mt-3 flex gap-1.5 overflow-x-auto px-5">
              {IDEAS.map((i) => (
                <Chip key={i} onClick={() => setMemo(i)} active={memo === i}>
                  {i}
                </Chip>
              ))}
            </div>
          </Step>

          <Step n={3} title="어디에 올릴까요?" done={channels.length > 0}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CHANNELS.map((c) => {
                const ok = connected(c.needs);
                const on = channels.includes(c.key);
                return (
                  <button
                    key={c.key}
                    disabled={!ok}
                    onClick={() => setChannels((v) => (on ? v.filter((x) => x !== c.key) : [...v, c.key]))}
                    className={cn('rounded-xl border p-3 text-left transition disabled:opacity-45', on ? 'border-brand bg-brand-soft/60 ring-2 ring-brand/15' : 'border-line hover:border-line-strong')}
                  >
                    <span className="flex items-center justify-between text-[14px] font-bold">
                      {POST_CHANNEL_LABEL[c.key]}
                      {on && <Check className="size-4 text-brand" strokeWidth={3} />}
                    </span>
                    <span className="text-xs text-ink-3">{ok ? c.hint : '연결 필요'}</span>
                  </button>
                );
              })}
            </div>
            {conns.data && (!connected('ig') || !connected('th')) && (
              <Link href="/settings/connections" className="mt-3 inline-block text-[13px] font-semibold text-brand">
                {!connected('ig') ? '인스타그램' : '스레드'} 연결하기 →
              </Link>
            )}
          </Step>

          <Step n={4} title="캡션" done={caption.trim().length > 0}>
            {!drafts && !writing && (
              <Button block size="lg" variant="soft" onClick={write} disabled={!canWrite}>
                <Sparkles className="size-4" /> AI 로 캡션 3개 만들기
              </Button>
            )}
            {writing && (
              <div className="flex flex-col items-center gap-2 rounded-2xl bg-brand-soft/50 py-8 text-center">
                <Loader2 className="size-6 animate-spin text-brand" />
                <p className="text-sm font-semibold text-brand-ink">{store?.name} 말투로 쓰고 있어요</p>
                <p className="text-xs text-ink-3">보통 10~30초 걸려요</p>
              </div>
            )}
            {drafts && (
              <>
                <div className="scrollbar-none -mx-5 flex snap-x gap-2 overflow-x-auto px-5 pb-1">
                  {drafts.map((d, i) => (
                    <button
                      key={i}
                      onClick={() => choose(drafts, i)}
                      className={cn('w-64 shrink-0 snap-start rounded-2xl border p-3.5 text-left transition', pick === i ? 'border-brand bg-brand-soft/50 ring-2 ring-brand/15' : 'border-line hover:border-line-strong')}
                    >
                      <span className="text-xs font-bold text-brand">{d.title}</span>
                      <span className="mt-1 line-clamp-4 block text-[13px] leading-relaxed whitespace-pre-wrap text-ink-2">{d.caption}</span>
                    </button>
                  ))}
                </div>
                <Textarea className="mt-3" rows={6} value={caption} onChange={(e) => setCaption(e.target.value)} />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {tags.map((t) => (
                    <button key={t} onClick={() => setTags((v) => v.filter((x) => x !== t))} className="inline-flex items-center gap-1 rounded-full bg-info-soft px-2.5 py-1 text-xs font-semibold text-info">
                      #{t} <X className="size-3" />
                    </button>
                  ))}
                  <button onClick={write} className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-ink-2">
                    <Sparkles className="size-3" /> 다시 쓰기
                  </button>
                </div>
              </>
            )}
          </Step>

          <Step n={5} title="언제 올릴까요?">
            <div className="grid grid-cols-2 gap-2">
              {(['now', 'later'] as const).map((w) => (
                <button key={w} onClick={() => setWhen(w)} className={cn('h-12 rounded-xl border text-[14px] font-bold transition', when === w ? 'border-brand bg-brand-soft/60 text-brand-ink' : 'border-line text-ink-2')}>
                  {w === 'now' ? '지금 바로' : '예약'}
                </button>
              ))}
            </div>
            {when === 'later' && <Input type="datetime-local" className="mt-3" value={at} onChange={(e) => setAt(e.target.value)} />}
          </Step>

          <div className="pb-safe sticky bottom-[calc(62px+var(--lite-safe-bottom,env(safe-area-inset-bottom)))] z-20 -mx-4 border-t border-line bg-canvas/90 px-4 py-3 backdrop-blur-xl lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
            <Button block size="lg" disabled={!canSubmit} loading={saving} onClick={submit}>
              {!saving && <Send className="size-4" />}
              {when === 'later' ? '예약하기' : '지금 올리기'}
            </Button>
            {!canSubmit && <p className="mt-1.5 text-center text-xs text-ink-3">사진 · 채널 · 캡션이 있어야 올릴 수 있어요</p>}
          </div>
        </div>

        {/* 미리보기 */}
        <div className="hidden lg:block">
          <div className="sticky top-8">
            <p className="mb-2 text-[13px] font-semibold text-ink-3">인스타그램 미리보기</p>
            <Card className="overflow-hidden">
              <div className="flex items-center gap-2.5 p-3">
                <Avatar name={store?.name ?? null} size={32} />
                <span className="text-[13px] font-bold">{store?.name}</span>
              </div>
              <div className="aspect-[4/5] bg-muted">
                {media[0] ? (
                  media[0].kind === 'video' ? <video src={media[0].url} className="size-full object-cover" muted /> : <img src={media[0].url} alt="" className="size-full object-cover" />
                ) : (
                  <div className="flex size-full items-center justify-center text-ink-3">
                    <ImagePlus className="size-10" />
                  </div>
                )}
              </div>
              <div className="flex gap-3.5 px-3 pt-3 text-ink">
                <Heart className="size-6" />
                <MessageCircle className="size-6" />
                <Send className="size-6" />
                <Bookmark className="ml-auto size-6" />
              </div>
              <p className="line-clamp-6 px-3 pt-2 pb-4 text-[13px] leading-relaxed whitespace-pre-wrap">
                <span className="font-bold">{store?.name} </span>
                {caption || <span className="text-ink-3">캡션이 여기 보여요</span>}
                {tags.length > 0 && <span className="text-info">{'\n' + tags.map((t) => `#${t}`).join(' ')}</span>}
              </p>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
