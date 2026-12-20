import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';
import { CurrentUser } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { J } from '../prisma/json';
import { notifySettingsOf } from './notifications.service';
import { storedPlatform } from './push-rules';

class PushTokenDto {
  @IsString() @Length(10, 500) token!: string;
  @IsIn(['ios', 'android', 'web']) platform!: 'ios' | 'android' | 'web';
  /** iOS 개발 빌드(Xcode)면 true: APNs 개발 서버로 보낸다 */
  @IsOptional() @IsBoolean() sandbox?: boolean;
}

class SettingsDto {
  @IsOptional() @IsBoolean() badReview?: boolean;
  @IsOptional() @IsBoolean() dailyDigest?: boolean;
  @IsOptional() @IsBoolean() weeklyReport?: boolean;
  @IsOptional() @IsBoolean() challenge?: boolean;
}

@Controller()
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  /** 앱이 받은 기기 토큰 (같은 기기에 다른 사람이 로그인하면 옮긴다) */
  @Post('push/token')
  @HttpCode(200)
  async token(@CurrentUser() u: AuthUser, @Body() d: PushTokenDto) {
    const platform = storedPlatform(d.platform, d.sandbox);
    await this.prisma.pushToken.upsert({
      where: { token: d.token },
      create: { token: d.token, platform, userId: u.id },
      update: { platform, userId: u.id },
    });
    return { ok: true };
  }

  @Get('notifications/settings')
  async settings(@CurrentUser() u: AuthUser) {
    const x = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { notify: true } });
    return notifySettingsOf(x.notify);
  }

  @Patch('notifications/settings')
  async update(@CurrentUser() u: AuthUser, @Body() d: SettingsDto) {
    const x = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { notify: true } });
    const next = { ...notifySettingsOf(x.notify), ...d };
    await this.prisma.user.update({ where: { id: u.id }, data: { notify: J(next) } });
    return next;
  }

  /** 앱 알림함 (최근 50개) */
  @Get('notifications')
  list(@CurrentUser() u: AuthUser) {
    return this.prisma.notification.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 50 });
  }
}
