import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsIn, IsISO8601, IsObject, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import type { PostChannel, PostMediaInput } from '@lite/shared';
import { CurrentUser, Paid } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { PostsService } from './posts.service';

const CHS = ['ig', 'reel', 'story', 'th'];

class CaptionsDto {
  @IsString() @MaxLength(500) memo!: string;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) media!: string[];
  @IsArray() @IsIn(CHS, { each: true }) channels!: PostChannel[];
}

class CreatePostDto {
  @IsOptional() @IsString() @MaxLength(500) memo?: string;
  @IsString() @MaxLength(2200) caption!: string;
  @IsOptional() @IsArray() @IsString({ each: true }) hashtags?: string[];
  /** 주소 문자열 또는 { url, kind, sourceUrl, overlayUrl, ratio } (서비스에서 확인) */
  @IsOptional() @IsArray() @ArrayMaxSize(10) media?: (string | PostMediaInput)[];
  @IsArray() @IsIn(CHS, { each: true }) channels!: PostChannel[];
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() scheduledAt?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) templateId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsObject() templateTexts?: Record<string, string> | null;
}

class UpdatePostDto {
  @IsOptional() @IsString() @MaxLength(500) memo?: string;
  @IsOptional() @IsString() @MaxLength(2200) caption?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) hashtags?: string[];
  /** 주소 문자열 또는 { url, kind, sourceUrl, overlayUrl, ratio } (서비스에서 확인) */
  @IsOptional() @IsArray() @ArrayMaxSize(10) media?: (string | PostMediaInput)[];
  @IsOptional() @IsArray() @IsIn(CHS, { each: true }) channels?: PostChannel[];
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() scheduledAt?: string | null;
}

/** 결제한 사장님만 (auth.decorators.ts) */
@Paid()
@Controller()
export class PostsController {
  constructor(private readonly svc: PostsService) {}

  @Post('stores/:id/captions')
  @HttpCode(200)
  captions(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: CaptionsDto) {
    return this.svc.captions(u, id, d);
  }

  @Get('stores/:id/posts')
  list(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('status') status?: string) {
    return this.svc.list(u, id, status);
  }

  @Post('stores/:id/posts')
  create(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: CreatePostDto) {
    return this.svc.create(u, id, d);
  }

  @Patch('posts/:id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: UpdatePostDto) {
    return this.svc.update(u, id, d);
  }

  @Post('posts/:id/retry')
  @HttpCode(200)
  retry(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.retry(u, id);
  }

  @Delete('posts/:id')
  cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.cancel(u, id);
  }
}
