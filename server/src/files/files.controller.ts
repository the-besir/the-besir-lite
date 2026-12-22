import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsInt, IsString, Matches, Max, Min } from 'class-validator';
import { randomBytes } from 'node:crypto';
import { CurrentUser, Paid } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { MediaCompressor } from './media-compress';
import { StorageService } from './storage.service';

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};
const MIMES = Object.keys(EXT);
/** 사진 30MB · 영상 500MB (바로 올리기). 서버로 올리기는 100MB */
const MAX = { image: 30 * 1024 * 1024, video: 500 * 1024 * 1024 };

class PresignDto {
  @IsIn(MIMES) mime!: string;
  @IsInt() @Min(1) @Max(MAX.video) size!: number;
}

class CompleteDto {
  @IsString() @Matches(/^media\/[\w-]+\/[\w.-]+$/) key!: string;
  @IsIn(MIMES) mime!: string;
  @IsInt() @Min(1) @Max(MAX.video) size!: number;
}

const kindOf = (mime: string) => (mime.startsWith('video/') ? 'video' : 'image');
/** 영상은 형식과 상관없이 .mp4 키: 올린 뒤 서버가 같은 키에 mp4 로 압축해 덮어써서 주소가 바뀌지 않는다 */
const newKey = (userId: string, mime: string) =>
  `media/${userId}/${Date.now()}-${randomBytes(6).toString('hex')}.${kindOf(mime) === 'video' ? 'mp4' : EXT[mime]}`;

/** 게시물 사진 · 영상 올리기 */
/** 결제한 사장님만 (auth.decorators.ts) */
@Paid()
@Controller('files')
export class FilesController {
  constructor(
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
    private readonly compressor: MediaCompressor,
  ) {}

  /** 서버로 올리기 (100MB 까지, 로컬 저장 · 바로 올리기가 안 될 때) */
  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 100 * 1024 * 1024 } }))
  async upload(@CurrentUser() u: AuthUser, @UploadedFile() f?: Express.Multer.File) {
    if (!f) throw new BadRequestException('파일을 골라 주세요.');
    if (!EXT[f.mimetype]) throw new BadRequestException('사진(jpg · png · webp) 또는 영상(mp4 · mov)만 올릴 수 있어요.');
    const kind = kindOf(f.mimetype);
    const key = newKey(u.id, f.mimetype);
    const url = await this.storage.put(key, f.buffer, f.mimetype);
    await this.prisma.file.create({ data: { userId: u.id, key, url, mime: f.mimetype, size: f.size, kind } });
    this.compressor.enqueue(url, f.mimetype, f.size);
    return { url, kind };
  }

  /**
   * 바로 올리기 1: 저장소에 올릴 주소를 받는다 (S3 가 없으면 { uploadUrl: null } → 서버로 올리기).
   * Vercel 중계는 요청이 4.5MB 로 막혀서 큰 영상은 이 길로만 올라간다.
   */
  @Post('presign')
  @HttpCode(200)
  presign(@CurrentUser() u: AuthUser, @Body() d: PresignDto) {
    const kind = kindOf(d.mime);
    if (d.size > MAX[kind]) throw new BadRequestException(kind === 'video' ? '영상은 500MB 까지 올릴 수 있어요.' : '사진은 30MB 까지 올릴 수 있어요.');
    const key = newKey(u.id, d.mime);
    const p = this.storage.presignPut(key, d.mime);
    if (!p) return { uploadUrl: null };
    return { uploadUrl: p.uploadUrl, headers: { 'content-type': d.mime }, key, url: p.url, kind };
  }

  /** 바로 올리기 2: 다 올렸으면 기록한다 (내 폴더의 키만) */
  @Post('complete')
  @HttpCode(200)
  async complete(@CurrentUser() u: AuthUser, @Body() d: CompleteDto) {
    if (!d.key.startsWith(`media/${u.id}/`)) throw new BadRequestException('내 파일이 아니에요.');
    const url = this.storage.presignPut(d.key, d.mime)?.url;
    if (!url) throw new BadRequestException('바로 올리기를 쓰지 않는 서버예요.');
    const kind = kindOf(d.mime);
    await this.prisma.file.create({ data: { userId: u.id, key: d.key, url, mime: d.mime, size: d.size, kind } });
    this.compressor.enqueue(url, d.mime, d.size);
    return { url, kind };
  }

  /**
   * 우리 저장소의 사진(틀 PNG 등)을 같은 주소로 받아 오기. 화면이 캔버스에 그릴 때 다른 주소 그림이면
   * 브라우저가 결과를 못 꺼내게 막아서(CORS), 앱 · 운영자 화면은 이 길로 받는다. 우리 파일 · 사진만, 10MB 까지
   */
  @Get('proxy')
  async proxy(@Query('url') url: string | undefined, @Res({ passthrough: true }) res: Response) {
    if (!url || !this.storage.isOwnUrl(url)) throw new BadRequestException('우리 파일 주소가 아니에요.');
    const ext = /\.(png|jpe?g|webp)(\?|$)/i.exec(url)?.[1]?.toLowerCase();
    if (!ext) throw new BadRequestException('사진만 받을 수 있어요.');
    const buf = await this.storage.read(url);
    if (buf.length > 10 * 1024 * 1024) throw new BadRequestException('파일이 너무 커요.');
    res.set({ 'content-type': ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg', 'cache-control': 'private, max-age=3600' });
    return new StreamableFile(buf);
  }
}
