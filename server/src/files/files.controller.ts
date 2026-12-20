import { BadRequestException, Controller, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import { CurrentUser } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

/** 게시물 사진 · 영상 올리기 (100MB 까지) */
@Controller('files')
export class FilesController {
  constructor(
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
  ) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 100 * 1024 * 1024 } }))
  async upload(@CurrentUser() u: AuthUser, @UploadedFile() f?: Express.Multer.File) {
    if (!f) throw new BadRequestException('파일을 골라 주세요.');
    const ext = EXT[f.mimetype];
    if (!ext) throw new BadRequestException('사진(jpg · png · webp) 또는 영상(mp4 · mov)만 올릴 수 있어요.');
    const kind = f.mimetype.startsWith('video/') ? 'video' : 'image';
    const key = `media/${u.id}/${Date.now()}-${randomBytes(6).toString('hex')}.${ext}`;
    const url = await this.storage.put(key, f.buffer, f.mimetype);
    await this.prisma.file.create({ data: { userId: u.id, key, url, mime: f.mimetype, size: f.size, kind } });
    return { url, kind };
  }
}
