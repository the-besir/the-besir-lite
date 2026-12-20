import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AuthUser } from './auth.types';

/**
 * 접근 규칙 (기본: 로그인한 누구나 — 사장님 · 운영자)
 * - @Public()       로그인 없이 (맥미니 작업장 API 는 여기에 WorkerGuard 를 붙인다)
 * - @OperatorOnly() 운영자만 (/admin/*)
 */
export const RULE_KEY = 'auth:rule';
export type Rule = { type: 'public' } | { type: 'operator' };

export const Public = () => SetMetadata(RULE_KEY, { type: 'public' });
export const OperatorOnly = () => SetMetadata(RULE_KEY, { type: 'operator' });

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest<{ user: AuthUser }>().user,
);
