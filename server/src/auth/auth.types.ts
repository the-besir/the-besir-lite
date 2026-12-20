import type { Role } from '@prisma/client';

/** 요청마다 가드가 붙여 주는 로그인 사용자 */
export interface AuthUser {
  id: string;
  role: Role;
  name: string;
}

export interface JwtPayload {
  sub: string;
  role: Role;
}
