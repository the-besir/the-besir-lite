import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { env } from '../common/env';
import type { AiOut } from './ai-queue.service';

/**
 * 서버 안에서 구독 Claude Code(`claude -p`)로 AI 작업 하나를 처리한다 (안성깍두기 server-ai.runner 와 같은 방식).
 * 구독 로그인은 CLAUDE_CODE_OAUTH_TOKEN (맥에서 `claude setup-token`). 맥미니 작업자(the-besir-collector
 * src/ai/claude.ts)와 같은 인자: 라이트 작업은 도구 · 웹 검색이 없고, 첨부가 있으면 그 폴더 Read 만 허용한다.
 */
export const cliOn = () => !!env('CLAUDE_CODE_OAUTH_TOKEN');

const LIMIT = /사용 한도|usage limit|limit reached|hit your limit|rate.?limit|overloaded|429/i;

export class CliError extends Error {
  constructor(
    message: string,
    /** 구독 한도처럼 조금 뒤에 다시 하면 되는 실패 */
    readonly limited = false,
  ) {
    super(message);
  }
}

export async function runClaudeCli(t: {
  system: string;
  prompt: string;
  effort?: 'low' | 'medium' | 'high';
  files?: { name: string; data: Buffer }[];
}): Promise<AiOut> {
  const dir = mkdtempSync(join(tmpdir(), 'lite-ai-'));
  try {
    const paths: string[] = [];
    if (t.files?.length) {
      mkdirSync(join(dir, 'files'));
      t.files.forEach((f, i) => {
        // 이름 겹침 · 경로 문자 막기
        const p = join(dir, 'files', `${i + 1}-${basename(f.name).replace(/[^\p{L}\p{N}._ -]/gu, '_')}`);
        writeFileSync(p, f.data);
        paths.push(p);
      });
    }
    const tools = paths.length ? ['Read'] : [];
    const args = ['-p', '--output-format', 'json', '--no-session-persistence', '--permission-prompts', 'none'];
    args.push('--tools', tools.join(','), '--strict-mcp-config');
    if (tools.length) args.push('--allowedTools', tools.join(','), '--add-dir', join(dir, 'files'));
    if (t.effort) args.push('--effort', t.effort);
    const model = env('AI_SERVER_MODEL') ?? env('AI_MODEL');
    if (model) args.push('--model', model);
    args.push('--system-prompt', t.system);
    const prompt = paths.length
      ? `${t.prompt}\n\n첨부 파일 (Read 도구로 직접 열어 읽는다):\n${paths.map((p) => `- ${p}`).join('\n')}`
      : t.prompt;
    return parseCli(await exec(args, prompt, dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function exec(args: string[], input: string, cwd: string) {
  const bin = env('CLAUDE_BIN') ?? 'claude';
  const timeoutMs = Number(env('AI_SERVER_TIMEOUT_MS')) || 8 * 60_000;
  // 서버 비밀값(DB 주소 · 암호화 키 · ANTHROPIC_API_KEY)은 넘기지 않는다
  const childEnv: NodeJS.ProcessEnv = { DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1' };
  for (const k of ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'TZ', 'TMPDIR', 'CLAUDE_CODE_OAUTH_TOKEN'])
    if (process.env[k]) childEnv[k] = process.env[k];
  return new Promise<string>((resolve, reject) => {
    const p = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: childEnv });
    let out = '';
    let errOut = '';
    const timer = setTimeout(() => {
      p.kill('SIGTERM');
      reject(new CliError(`${Math.round(timeoutMs / 60_000)}분 안에 끝나지 않았어요`));
    }, timeoutMs);
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.stderr.on('data', (d: Buffer) => (errOut += d.toString()));
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(new CliError(`Claude Code 를 실행하지 못했어요 (${bin}): ${e.message}`));
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (out.trim()) return resolve(out);
      const msg = (errOut || `끝남 코드 ${code}`).trim().slice(-500);
      reject(new CliError(msg, LIMIT.test(msg)));
    });
    p.stdin.end(input);
  });
}

interface CliResult {
  subtype?: string;
  is_error?: boolean;
  result?: string;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  total_cost_usd?: number;
  duration_ms?: number;
  modelUsage?: Record<string, { outputTokens?: number }>;
}

/** claude -p --output-format json 결과 */
export function parseCli(raw: string): AiOut {
  let r: CliResult;
  try {
    r = JSON.parse(raw.trim().split('\n').pop()!) as CliResult;
  } catch {
    throw new CliError(`Claude Code 결과를 읽지 못했어요: ${raw.slice(0, 300)}`);
  }
  const text = (r.result ?? '').trim();
  if (r.is_error || (r.subtype && r.subtype !== 'success')) {
    const msg = text || r.subtype || '알 수 없는 오류';
    throw new CliError(msg.slice(0, 500), LIMIT.test(msg));
  }
  return {
    text,
    // 보조 일에 작은 모델도 쓴다: 가장 많이 쓴 모델이 답한 모델
    model: Object.entries(r.modelUsage ?? {}).sort(
      (a, b) => (b[1].outputTokens ?? 0) - (a[1].outputTokens ?? 0),
    )[0]?.[0],
    usage: {
      input: r.usage?.input_tokens ?? 0,
      output: r.usage?.output_tokens ?? 0,
      cache: r.usage?.cache_read_input_tokens ?? 0,
      cacheWrite: r.usage?.cache_creation_input_tokens ?? 0,
      // 구독이라 실제로 내는 돈은 아니다: API 로 바꾸면 얼마인지 보려고 남긴다
      ...(typeof r.total_cost_usd === 'number' ? { costUsd: r.total_cost_usd } : {}),
      ...(typeof r.duration_ms === 'number' ? { ms: r.duration_ms } : {}),
    },
  };
}
