import type { Prisma } from '@prisma/client';

/** 아무 값 → Prisma Json 입력 */
export const J = (v: unknown) => v as Prisma.InputJsonValue;
