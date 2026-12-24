import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { CurrentUser, Member, Public } from '../auth/auth.decorators';
import type { AuthUser, JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { ConnectionsService } from './connections.service';

class PasswordDto {
  @IsString() @Length(1, 100) username!: string;
  @IsString() @Length(1, 200) password!: string;
}

class AnswerDto {
  @IsOptional() @IsString() @MaxLength(40) answer?: string;
}

/** 채널 연결은 처음 시작 튜토리얼이라 결제 전에도 연다. 대신 카드 등록이 먼저 (AccountService.setupPlan) */
@Member()
@Controller()
export class ConnectionsController {
  constructor(
    private readonly svc: ConnectionsService,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('stores/:id/connections')
  list(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.list(u, id);
  }

  @Post('stores/:id/connections/:channel')
  connect(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('channel') ch: string, @Body() d: PasswordDto) {
    return this.svc.connectPassword(u, id, ch, d.username, d.password);
  }

  @Get('connections/:id')
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.get(u, id);
  }

  @Post('connections/:id/challenge')
  @HttpCode(200)
  answer(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: AnswerDto) {
    return this.svc.answer(u, id, d.answer ?? '');
  }

  /** 재인증 요청 (저장된 아이디 · 비번으로 로그인을 처음부터) */
  @Post('connections/:id/relogin')
  @HttpCode(200)
  relogin(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.relogin(u, id);
  }

  /** 로그인 취소 (로그인 중 · 추가 인증 기다림) */
  @Post('connections/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.cancelLogin(u, id);
  }

  @Delete('connections/:id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }

  /**
   * Meta 로그인으로 이동. 앱 BFF 가 Bearer 로 부르면 302 를 넘겨주고,
   * 브라우저가 바로 열 때는 ?token=<JWT> 도 받는다.
   */
  @Get('oauth/:channel/start')
  @Public()
  async start(
    @Req() req: Request,
    @Res() res: Response,
    @Param('channel') ch: string,
    @Query('storeId') storeId: string,
    @Query('token') qToken?: string,
  ) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || qToken;
    if (!token) throw new UnauthorizedException('로그인이 필요해요.');
    let p: JwtPayload;
    try {
      p = this.jwt.verify<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('로그인이 만료됐어요.');
    }
    const user = await this.prisma.user.findUnique({ where: { id: p.sub } });
    if (!user || user.deletedAt) throw new UnauthorizedException('사용할 수 없는 계정이에요.');
    const url = await this.svc.oauthStart({ id: user.id, role: user.role, name: user.name }, ch, storeId);
    res.redirect(302, url);
  }

  /**
   * Meta 앱 설정에 넣는 주소 (POST, form: signed_request).
   * 연결 해제: ${API_URL}/api/v1/oauth/<ig|th>/deauthorize · 데이터 삭제: ${API_URL}/api/v1/oauth/<ig|th>/deletion
   */
  @Post('oauth/:channel/deauthorize')
  @Public()
  @HttpCode(200)
  deauthorize(@Param('channel') ch: string, @Body('signed_request') signed?: string) {
    return this.svc.metaCallback(ch, 'deauthorize', signed);
  }

  @Post('oauth/:channel/deletion')
  @Public()
  @HttpCode(200)
  deletion(@Param('channel') ch: string, @Body('signed_request') signed?: string) {
    return this.svc.metaCallback(ch, 'deletion', signed);
  }

  @Get('oauth/:channel/callback')
  @Public()
  async callback(
    @Res() res: Response,
    @Param('channel') ch: string,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ) {
    res.redirect(302, await this.svc.oauthCallback(ch, code, state, error));
  }
}
