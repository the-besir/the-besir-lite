'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, Segmented } from '@lite/ui';
import { PageTitle } from '@/components/shell';
import { api } from '@/lib/api';
import { useQuery } from '@/lib/query';
import { PostTab } from './post-tab';
import { ToneTab } from './tone-tab';

type Tab = 'tone' | 'post';

export default function TemplatesPage() {
  const [tab, setTab] = useState<Tab>('tone');
  const tones = useQuery('tpl:tone', () => api.toneTemplates());
  const posts = useQuery('tpl:post', () => api.postTemplates());
  // 추가 버튼은 탭 안에서 시트를 연다 (값이 바뀔 때마다 새로 열림)
  const [adding, setAdding] = useState(0);

  return (
    <>
      <PageTitle
        title="템플릿"
        desc={tab === 'tone' ? '사장님이 고르는 답글 · 글쓰기 말투예요' : '인스타 · 스레드에 올릴 때 사진 · 영상에 입히는 틀이에요'}
        right={
          <Button onClick={() => setAdding((n) => n + 1)}>
            <Plus className="size-4" /> {tab === 'tone' ? '말투 추가' : '게시글 템플릿 추가'}
          </Button>
        }
      />
      <Segmented
        className="mb-4"
        value={tab}
        onChange={(v) => {
          setTab(v);
          setAdding(0);
        }}
        options={[
          { value: 'tone', label: '말투 템플릿', count: tones.data?.length },
          { value: 'post', label: '게시글 템플릿', count: posts.data?.length },
        ]}
      />
      {tab === 'tone' ? <ToneTab list={tones.data} error={tones.error} adding={adding} /> : <PostTab list={posts.data} error={posts.error} adding={adding} />}
    </>
  );
}
