import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Store } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from './auth.types';

/** 매장 단위 접근 확인: 사장님은 자기 매장만, 운영자는 전부(대신 보기) */
@Injectable()
export class StoreAccess {
  constructor(private readonly prisma: PrismaService) {}

  async store(u: AuthUser, storeId: string): Promise<Store> {
    const s = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!s || s.deletedAt) throw new NotFoundException('매장을 찾을 수 없어요.');
    if (s.ownerId !== u.id && u.role !== 'OPERATOR') throw new ForbiddenException('내 매장이 아니에요.');
    return s;
  }

  async item(u: AuthUser, itemId: string) {
    const it = await this.prisma.inboxItem.findUnique({ where: { id: itemId } });
    if (!it) throw new NotFoundException('리뷰 · 댓글을 찾을 수 없어요.');
    const store = await this.store(u, it.storeId);
    return { item: it, store };
  }

  async connection(u: AuthUser, id: string) {
    const c = await this.prisma.connection.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('연결을 찾을 수 없어요.');
    const store = await this.store(u, c.storeId);
    return { conn: c, store };
  }

  async post(u: AuthUser, id: string) {
    const p = await this.prisma.post.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('게시물을 찾을 수 없어요.');
    const store = await this.store(u, p.storeId);
    return { post: p, store };
  }
}
