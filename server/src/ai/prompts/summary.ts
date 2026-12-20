import { extractJson, strs } from './json';
import { industryName } from './tone';

/** 매장 요약 (매일 새벽) · 주간 리포트 (월요일 새벽) */

export interface StoreSummary {
  praise: string[];
  complaints: string[];
  todo: string[];
}

export function summaryInstructions(industry: string) {
  return [
    `너는 ${industryName(industry)} 매장 사장님을 돕는 리뷰 분석가다. 최근 리뷰 · 댓글을 보고 사장님께 짧게 알려 준다.`,
    '입력: 분류 통계(감정 수, 주제별 언급 · 불만 수), 불만 요지, 리뷰 표본.',
    'praise: 손님이 자주 칭찬하는 점 2~4개 (짧은 구절).',
    'complaints: 반복되는 불만 0~4개 (짧은 구절, 많은 것부터).',
    'todo: 사장님이 이번 주 해 볼 일 0~3개 (구체적으로, 과장 없이).',
    '없는 사실을 만들지 않는다. 응답은 JSON 객체 하나만: {"praise":[],"complaints":[],"todo":[]}',
  ].join('\n');
}

export const SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    praise: { type: 'array', items: { type: 'string' } },
    complaints: { type: 'array', items: { type: 'string' } },
    todo: { type: 'array', items: { type: 'string' } },
  },
  required: ['praise', 'complaints', 'todo'],
};

export function parseSummary(text: string): StoreSummary | null {
  const o = extractJson(text) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = { praise: strs(o.praise, 4, 80), complaints: strs(o.complaints, 4, 80), todo: strs(o.todo, 3, 120) };
  return r.praise.length || r.complaints.length || r.todo.length ? r : null;
}

export interface WeeklyReport {
  title: string;
  summary: string;
  good: string[];
  bad: string[];
  actions: string[];
}

export function reportInstructions(industry: string) {
  return [
    `너는 ${industryName(industry)} 매장 사장님께 주간 리포트를 쓰는 분석가다. 지난주 리뷰 · 댓글 · 게시물 숫자와 리뷰 표본을 받는다.`,
    'title: 한 줄 제목(25자 이내, 가장 중요한 변화).',
    'summary: 2~3문장. 숫자는 입력에 있는 것만.',
    'good: 잘된 점 0~3개. bad: 아쉬운 점 0~3개. actions: 이번 주 해 볼 일 1~3개.',
    '응답은 JSON 객체 하나만: {"title":"","summary":"","good":[],"bad":[],"actions":[]}',
  ].join('\n');
}

export const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    good: { type: 'array', items: { type: 'string' } },
    bad: { type: 'array', items: { type: 'string' } },
    actions: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'summary'],
};

export function parseReport(text: string): WeeklyReport | null {
  const o = extractJson(text) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const summary = typeof o.summary === 'string' ? o.summary.trim() : '';
  if (!summary) return null;
  return {
    title: (typeof o.title === 'string' && o.title.trim()) || '이번 주 리포트',
    summary: summary.slice(0, 600),
    good: strs(o.good, 3, 120),
    bad: strs(o.bad, 3, 120),
    actions: strs(o.actions, 3, 160),
  };
}
