import { AGE_RANGES } from '@lite/shared';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { AccountService } from '../core/account.service';
import { CurrentUser, Public } from './auth.decorators';
import { AuthService } from './auth.service';
import type { AuthUser } from './auth.types';

class OauthDto {
  /** 카카오 · 네이버는 꼭, 애플은 idToken 이 없을 때 */
  @IsOptional() @IsString() @MaxLength(2000) code?: string;
  @IsOptional() @IsString() @MaxLength(500) redirectUri?: string;
  @IsOptional() @IsString() @MaxLength(200) state?: string;
  /** 애플 form_post 의 id_token (있으면 코드 교환 없이 검증만) */
  @IsOptional() @IsString() @MaxLength(5000) idToken?: string;
  /** 애플 form_post 의 user (처음 로그인 때만, JSON 문자열) */
  @IsOptional() @IsString() @MaxLength(2000) user?: string;
  /** 앱에서 카카오톡으로 로그인하고 받은 액세스 토큰 (있으면 코드 교환 없이) */
  @IsOptional() @IsString() @MaxLength(2000) accessToken?: string;
}

class OperatorGoogleDto {
  @IsString() @MaxLength(2000) code!: string;
  @IsString() @MaxLength(500) redirectUri!: string;
}

class ProfileDto {
  @IsString() @Length(1, 40) name!: string;
  @IsIn(['M', 'F']) gender!: 'M' | 'F';
  @IsIn([...AGE_RANGES]) ageRange!: (typeof AGE_RANGES)[number];
  @IsString() @Length(9, 20) phone!: string;
  @IsOptional() @IsBoolean() agreeTerms?: boolean;
  @IsOptional() @IsBoolean() marketing?: boolean;
}

class DevLoginDto {
  @IsEmail() email!: string;
  @IsOptional() @IsString() @MaxLength(40) name?: string;
  @IsOptional() @IsIn(['OWNER', 'OPERATOR']) role?: 'OWNER' | 'OPERATOR';
}

@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountService,
  ) {}

  @Post('auth/oauth/:provider')
  @Public()
  @HttpCode(200)
  oauth(@Param('provider') provider: string, @Body() d: OauthDto) {
    return this.auth.oauth(provider, d.code ?? '', d.redirectUri ?? '', d.state, { idToken: d.idToken, user: d.user }, d.accessToken);
  }

  /** 운영자 콘솔: 구글 로그인 (사장님 계정은 안 만든다) */
  @Post('auth/operator/google')
  @Public()
  @HttpCode(200)
  operatorGoogle(@Body() d: OperatorGoogleDto) {
    return this.auth.operatorGoogle(d.code, d.redirectUri);
  }

  @Post('auth/dev-login')
  @Public()
  @HttpCode(200)
  dev(@Body() d: DevLoginDto) {
    return this.auth.devLogin(d.email, d.name, d.role);
  }

  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return this.account.me(u.id);
  }

  /** 가입 정보 (소셜 로그인에서 못 받은 이름 · 성별 · 연령대 · 연락처) */
  @Put('me/profile')
  profile(@CurrentUser() u: AuthUser, @Body() d: ProfileDto) {
    return this.auth.saveProfile(u.id, d);
  }

  @Delete('me')
  remove(@CurrentUser() u: AuthUser) {
    return this.auth.deleteMe(u.id);
  }
}
