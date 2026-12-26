import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { CurrentUser, Member, OperatorOnly } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { PosService } from './pos.service';

class PosConnectDto {
  @IsString() @Length(1, 100) username!: string;
  @IsString() @Length(1, 200) password!: string;
  /** 접속 사이트 (POS 웹 관리자 로그인 화면 주소) */
  @IsString() @Length(4, 300) siteUrl!: string;
  /** 목록에서 고른 POS (PosVendor.key) */
  @IsOptional() @IsString() @Matches(/^[a-z0-9-]{1,40}$/) vendor?: string;
  /** 목록에 없을 때 사장님이 쓴 POS 이름 */
  @IsOptional() @IsString() @MaxLength(60) vendorName?: string;
}

class PosVendorDto {
  @IsOptional() @IsString() @Length(1, 60) name?: string;
  @IsOptional() @IsIn(['ready', 'failed']) status?: 'ready' | 'failed';
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

/** POS 매출 연결 (사장님) */
@Member()
@Controller()
export class PosController {
  constructor(private readonly svc: PosService) {}

  /** 고를 수 있는 POS (연동 코드가 있는 것) */
  @Get('pos/vendors')
  vendors() {
    return this.svc.options();
  }

  @Post('stores/:id/pos')
  connect(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: PosConnectDto) {
    return this.svc.connect(u, id, d);
  }
}

/** 운영자 콘솔 'POS 신청' */
@Controller('admin/pos-vendors')
@OperatorOnly()
export class AdminPosController {
  constructor(private readonly svc: PosService) {}

  @Get()
  list() {
    return this.svc.adminList();
  }

  /** 자동 개발 (다시) */
  @Post(':key/build')
  @HttpCode(200)
  build(@CurrentUser() u: AuthUser, @Param('key') key: string) {
    return this.svc.adminBuild(u, key);
  }

  @Patch(':key')
  update(@CurrentUser() u: AuthUser, @Param('key') key: string, @Body() d: PosVendorDto) {
    return this.svc.adminUpdate(u, key, d);
  }
}
