import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { INDUSTRY_LABEL } from '@lite/shared';
import { CurrentUser, Member, Paid } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { HomeService } from './home.service';
import { NaverPlacesService } from './naver-places';
import { searchPlaces } from './places';
import { StoresService } from './stores.service';

const INDUSTRIES = Object.keys(INDUSTRY_LABEL);

class NaverConnectDto {
  @IsString() @Length(1, 100) username!: string;
  @IsString() @Length(1, 200) password!: string;
  /** 다른 네이버 계정의 매장 더하기 */
  @IsOptional() @IsBoolean() newStore?: boolean;
}

class CreateStoreDto {
  @IsString() @Length(1, 60) name!: string;
  @IsIn(INDUSTRIES) industry!: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
  @IsOptional() @IsString() @MaxLength(300) placeId?: string | null;
}

class AutoReplyDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(5) minRating?: number;
  /** HH:mm 또는 now(바로) */
  @IsOptional() @Matches(/^(\d{2}:\d{2}|now)$/) at?: string;
  /** 댓글 대상: all(질문 뺀 모든 댓글) · pos(좋은 댓글만) */
  @IsOptional() @IsIn(['all', 'pos']) commentTarget?: 'all' | 'pos';
}

class CommentAutoReplyDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
}

class ToneDto {
  /** 말투 템플릿 id (null 이면 고르지 않음) */
  @IsOptional() @IsString() @MaxLength(60) templateId?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) samples?: string[];
  @IsOptional() @IsIn(['friendly', 'polite', 'cheerful', 'calm']) style?: 'friendly' | 'polite' | 'cheerful' | 'calm';
  @IsOptional() @IsBoolean() emoji?: boolean;
  @IsOptional() @IsString() @MaxLength(60) signature?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) bannedWords?: string[];
  /** 게시글 해시태그 (인스타는 5개까지) */
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @MaxLength(60, { each: true }) postTags?: string[];
  @IsOptional() @IsObject() @ValidateNested() @Type(() => AutoReplyDto) autoReply?: AutoReplyDto;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => CommentAutoReplyDto) commentAutoReply?: CommentAutoReplyDto;
  /** 연결마다 자동 답글 { naver: { enabled }, bm: { enabled }, ... } (모르는 채널 · 칸은 서버가 버린다) */
  @IsOptional() @IsObject() autoReplies?: Record<string, { enabled?: boolean }>;
}

class UpdateStoreDto {
  @IsOptional() @IsString() @Length(1, 60) name?: string;
  @IsOptional() @IsIn(INDUSTRIES) industry?: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
  @IsOptional() @IsString() @MaxLength(300) placeId?: string | null;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ToneDto) tone?: ToneDto;
}

/** 결제한 사장님만 (auth.decorators.ts) */
@Paid()
@Controller()
export class StoresController {
  constructor(
    private readonly svc: StoresService,
    private readonly home: HomeService,
    private readonly naver: NaverPlacesService,
  ) {}

  /** 처음 연결: 스마트플레이스 네이버 계정 → 맥미니가 매장 목록을 읽어 매장을 만든다 (매장 등록 화면 없음) */
  @Member() // 튜토리얼 2단계 (결제 전, 카드 등록 뒤)
  @Post('naver/connect')
  naverConnect(@CurrentUser() u: AuthUser, @Body() d: NaverConnectDto) {
    return this.naver.connect(u, d.username, d.password, d.newStore);
  }

  /** 매장 목록은 결제 전에도 (앱이 처음 화면을 고를 때 쓴다) */
  @Member()
  @Get('stores')
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Member()
  @Get('places/search')
  places(@Query('q') q?: string) {
    return q?.trim() ? searchPlaces(q.trim().slice(0, 60)) : [];
  }

  @Post('stores')
  create(@CurrentUser() u: AuthUser, @Body() d: CreateStoreDto) {
    return this.svc.create(u, d);
  }

  @Patch('stores/:id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: UpdateStoreDto) {
    return this.svc.update(u, id, d);
  }

  @Get('stores/:id/home')
  homeOf(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.home.home(u, id);
  }

  @Get('stores/:id/analytics')
  analytics(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('days') days?: string) {
    return this.home.analytics(u, id, Number(days ?? 30));
  }
}
