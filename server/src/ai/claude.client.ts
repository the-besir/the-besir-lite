import { Injectable, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../common/env';
import type { AiOut } from './ai-queue.service';

/**
 * 예비 경로: 서버가 Claude API 를 직접 부른다 (AI_VIA 가 local 이 아닐 때, docs/PLAN.md 9.2 · 9.3).
 * 인증은 ANTHROPIC_API_KEY. 맥미니 구독 AI 와 같은 지시문 · 같은 작업 종류를 쓴다.
 */
@Injectable()
export class ClaudeClient {
  private client?: Anthropic;

  model() {
    return env('AI_MODEL') ?? 'claude-opus-5-5';
  }

  async run(t: {
    system: string;
    prompt: string;
    effort?: 'low' | 'medium' | 'high';
    images?: { mime: string; data: Buffer }[];
    maxTokens?: number;
  }): Promise<AiOut> {
    const started = Date.now();
    let res: Anthropic.Message;
    try {
      this.client ??= new Anthropic();
      const content: Anthropic.ContentBlockParam[] = [
        ...(t.images ?? []).map(
          (im): Anthropic.ImageBlockParam => ({
            type: 'image',
            source: {
              type: 'base64',
              media_type: im.mime as Anthropic.Base64ImageSource['media_type'],
              data: im.data.toString('base64'),
            },
          }),
        ),
        { type: 'text', text: t.prompt },
      ];
      res = await this.client.messages.create({
        model: this.model(),
        max_tokens: t.maxTokens ?? 4096,
        system: t.system,
        messages: [{ role: 'user', content }],
        output_config: { effort: t.effort ?? 'medium' },
      });
    } catch (e) {
      throw new ServiceUnavailableException(`Claude 호출 실패: ${(e as Error).message}`);
    }
    if (res.stop_reason === 'refusal') throw new UnprocessableEntityException('Claude 가 응답을 거절했어요.');
    return {
      text: res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''),
      model: res.model,
      usage: { input: res.usage.input_tokens, output: res.usage.output_tokens, ms: Date.now() - started },
    };
  }
}
