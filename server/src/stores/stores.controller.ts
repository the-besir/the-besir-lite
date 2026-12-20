import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { INDUSTRY_LABEL } from '@lite/shared';
import { CurrentUser } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { HomeService } from './home.service';
import { searchPlaces } from './places';
import { StoresService } from './stores.service';

const INDUSTRIES = Object.keys(INDUSTRY_LABEL);

class CreateStoreDto {
  @IsString() @Length(1, 60) name!: string;
  @IsIn(INDUSTRIES) industry!: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
  @IsOptional() @IsString() @MaxLength(300) placeId?: string | null;
}

class AutoReplyDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(5) minRating?: number;
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) at?: string;
}

class ToneDto {
  @IsOptional() @IsArray() @IsString({ each: true }) samples?: string[];
  @IsOptional() @IsIn(['friendly', 'polite', 'cheerful', 'calm']) style?: 'friendly' | 'polite' | 'cheerful' | 'calm';
  @IsOptional() @IsBoolean() emoji?: boolean;
  @IsOptional() @IsString() @MaxLength(60) signature?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) bannedWords?: string[];
  @IsOptional() @IsObject() @ValidateNested() @Type(() => AutoReplyDto) autoReply?: AutoReplyDto;
}

class UpdateStoreDto {
  @IsOptional() @IsString() @Length(1, 60) name?: string;
  @IsOptional() @IsIn(INDUSTRIES) industry?: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
  @IsOptional() @IsString() @MaxLength(300) placeId?: string | null;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ToneDto) tone?: ToneDto;
}

@Controller()
export class StoresController {
  constructor(
    private readonly svc: StoresService,
    private readonly home: HomeService,
  ) {}

  @Get('stores')
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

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
