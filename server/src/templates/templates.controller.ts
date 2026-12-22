import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { TEMPLATE_RATIOS, type TemplateRatio, type TemplateSlot } from '@lite/shared';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { CurrentUser, OperatorOnly, Paid } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { TemplatesService } from './templates.service';

const RATIOS = Object.keys(TEMPLATE_RATIOS);

class ToneTemplateDto {
  @IsString() @Length(1, 30) name!: string;
  @IsOptional() @IsString() @MaxLength(100) description?: string;
  @IsString() @Length(5, 1000) guide!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) samples?: string[];
  @IsOptional() @IsBoolean() emoji?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(999) order?: number;
}

class ToneTemplatePatchDto {
  @IsOptional() @IsString() @Length(1, 30) name?: string;
  @IsOptional() @IsString() @MaxLength(100) description?: string;
  @IsOptional() @IsString() @Length(5, 1000) guide?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) samples?: string[];
  @IsOptional() @IsBoolean() emoji?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(999) order?: number;
}

/** 글자 자리는 서버가 다듬는다 (cleanSlots) */
class PostTemplateDto {
  @IsString() @Length(1, 30) name!: string;
  @IsOptional() @IsString() @MaxLength(100) description?: string;
  @IsIn(RATIOS) ratio!: TemplateRatio;
  @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsUrl({ require_tld: false, require_protocol: true }) frameUrl?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(8) @Type(() => Object) slots?: TemplateSlot[];
  @IsOptional() @IsArray() @IsIn(['image', 'video'], { each: true }) kinds?: ('image' | 'video')[];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(999) order?: number;
}

class PostTemplatePatchDto {
  @IsOptional() @IsString() @Length(1, 30) name?: string;
  @IsOptional() @IsString() @MaxLength(100) description?: string;
  @IsOptional() @IsIn(RATIOS) ratio?: TemplateRatio;
  @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsUrl({ require_tld: false, require_protocol: true }) frameUrl?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(8) @Type(() => Object) slots?: TemplateSlot[];
  @IsOptional() @IsArray() @IsIn(['image', 'video'], { each: true }) kinds?: ('image' | 'video')[];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(999) order?: number;
}

/** 사장님: 켜진 템플릿 고르기 */
/** 결제한 사장님만 (auth.decorators.ts) */
@Paid()
@Controller()
export class TemplatesController {
  constructor(private readonly svc: TemplatesService) {}

  @Get('templates/tone')
  tones() {
    return this.svc.activeTones();
  }

  @Get('templates/post')
  posts() {
    return this.svc.activePosts();
  }
}

/** 운영자: 템플릿 등록 · 수정 · 삭제 */
@Controller('admin/templates')
@OperatorOnly()
export class AdminTemplatesController {
  constructor(private readonly svc: TemplatesService) {}

  @Get('tone')
  tones() {
    return this.svc.tones();
  }

  @Post('tone')
  createTone(@CurrentUser() u: AuthUser, @Body() d: ToneTemplateDto) {
    return this.svc.createTone(u.id, d);
  }

  @Patch('tone/:id')
  updateTone(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ToneTemplatePatchDto) {
    return this.svc.updateTone(u.id, id, d);
  }

  @Delete('tone/:id')
  deleteTone(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.deleteTone(u.id, id);
  }

  @Get('post')
  posts() {
    return this.svc.posts();
  }

  @Post('post')
  createPost(@CurrentUser() u: AuthUser, @Body() d: PostTemplateDto) {
    return this.svc.createPost(u.id, d);
  }

  @Patch('post/:id')
  updatePost(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: PostTemplatePatchDto) {
    return this.svc.updatePost(u.id, id, d);
  }

  @Delete('post/:id')
  deletePost(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.deletePost(u.id, id);
  }
}
