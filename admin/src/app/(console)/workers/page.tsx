'use client';

import { useState } from 'react';
import { Bot, Copy, HardDrive, Monitor, Plus, Trash2 } from 'lucide-react';
import { ago, type Worker } from '@lite/shared';
import { Badge, Button, Card, Field, Input, Meter, Segmented, Sheet, Skeleton, useToast } from '@lite/ui';
import { PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { left } from '@/lib/fmt';
import { invalidate, useQuery } from '@/lib/query';

export default function WorkersPage() {
  const { data } = useQuery('workers', () => api.workers(), { refreshMs: 15_000 });
  const [adding, setAdding] = useState(false);
  const browser = data?.filter((w) => w.kind === 'browser') ?? [];
  const ai = data?.filter((w) => w.kind === 'ai') ?? [];

  return (
    <>
      <PageTitle
        title="맥미니"
        desc="네이버 · 배달앱 · POS 브라우저 일과 구독 AI 를 맡는 맥"
        right={
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-4" /> 접속 키 발급
          </Button>
        }
      />
      {!data ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : (
        <>
          <Section title="브라우저" icon={<Monitor className="size-4" />} list={browser} />
          <Section title="AI (구독 Claude)" icon={<Bot className="size-4" />} list={ai} />
        </>
      )}
      <IssueSheet open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

function Section({ title, icon, list }: { title: string; icon: React.ReactNode; list: Worker[] }) {
  return (
    <section className="mb-6">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-2">
        {icon} {title} <span className="text-ink-3">{list.length}</span>
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((w) => (
          <WorkerCard key={w.id} w={w} />
        ))}
      </div>
    </section>
  );
}

function WorkerCard({ w }: { w: Worker }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const failRate = w.jobs24h ? (w.failed24h / w.jobs24h) * 100 : 0;
  const limited = w.subscription?.limitedUntil;

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold">{w.name}</div>
          <div className="text-xs text-ink-3">
            v{w.version} · {w.lastSeenAt ? ago(w.lastSeenAt) : '접속 전'}
          </div>
        </div>
        <Badge tone={!w.online ? 'bad' : limited ? 'warn' : 'ok'} dot>
          {!w.online ? '꺼짐' : limited ? '한도' : '켜짐'}
        </Badge>
      </div>

      <div className="mt-4">
        <div className="mb-1.5 flex justify-between text-xs text-ink-3">
          <span>동시 작업</span>
          <span className="tabular">
            {w.running} / {w.concurrency}
          </span>
        </div>
        <Meter value={w.running} max={w.concurrency} />
      </div>

      {w.disk && (
        <div className="mt-3">
          <div className="mb-1.5 flex justify-between text-xs text-ink-3">
            <span className="flex items-center gap-1">
              <HardDrive className="size-3" /> 디스크
            </span>
            <span className="tabular">
              {w.disk.usedGb} / {w.disk.totalGb}GB
            </span>
          </div>
          <Meter value={w.disk.usedGb} max={w.disk.totalGb} tone={w.disk.usedGb / w.disk.totalGb > 0.85 ? 'bad' : 'brand'} />
        </div>
      )}

      {w.subscription && (
        <div className={`mt-3 rounded-xl px-3 py-2 text-xs ${limited ? 'bg-warn-soft text-warn' : 'bg-muted text-ink-2'}`}>
          {w.subscription.label}
          {limited ? ` · 한도, ${left(limited)} 뒤 풀림 (그동안 다른 맥이 받음)` : ' · 정상'}
        </div>
      )}

      <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
        <div>
          <dt className="text-[11px] text-ink-3">{w.kind === 'browser' ? '계정' : '오늘'}</dt>
          <dd className="font-semibold tabular">{w.kind === 'browser' ? w.accounts : w.jobs24h.toLocaleString('ko-KR')}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-ink-3">24시간 작업</dt>
          <dd className="font-semibold tabular">{w.jobs24h.toLocaleString('ko-KR')}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-ink-3">실패</dt>
          <dd className={`font-semibold tabular ${failRate >= 2 ? 'text-bad' : ''}`}>{failRate.toFixed(1)}%</dd>
        </div>
      </dl>

      <div className="mt-3 flex justify-end">
        {confirm ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-ink-3">키를 회수할까요?</span>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              취소
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                await api.revokeWorker(w.id);
                toast(`${w.name} 키를 회수했어요`);
                invalidate('workers');
              }}
            >
              회수
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
            <Trash2 className="size-3.5" /> 키 회수
          </Button>
        )}
      </div>
    </Card>
  );
}

function IssueSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'browser' | 'ai'>('browser');
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    onClose();
    setTimeout(() => {
      setKey(null);
      setName('');
    }, 200);
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title={key ? '접속 키' : '접속 키 발급'}
      size="sm"
      footer={
        key ? (
          <Button block onClick={close}>
            닫기
          </Button>
        ) : (
          <Button
            block
            loading={busy}
            disabled={!name.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api.issueWorker({ name: name.trim(), kind });
                setKey(r.key);
                invalidate('workers');
              } finally {
                setBusy(false);
              }
            }}
          >
            발급
          </Button>
        )
      }
    >
      {key ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-2">이 키는 지금 한 번만 보여요. 맥미니의 the-besir-collector `.env` 에 넣어 주세요.</p>
          <div className="flex items-center gap-2 rounded-xl bg-muted p-3">
            <code className="min-w-0 flex-1 text-xs break-all">LITE_WORKER_KEY={key}</code>
            <Button
              size="icon"
              variant="ghost"
              aria-label="복사"
              onClick={() => {
                void navigator.clipboard.writeText(`LITE_WORKER_KEY=${key}`);
                toast('복사했어요');
              }}
            >
              <Copy className="size-4" />
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="이름">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="mac-lite-04" autoFocus />
          </Field>
          <Field label="맡을 일">
            <Segmented
              className="w-full"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'browser', label: '브라우저' },
                { value: 'ai', label: 'AI (구독 Claude)' },
              ]}
            />
          </Field>
        </div>
      )}
    </Sheet>
  );
}
