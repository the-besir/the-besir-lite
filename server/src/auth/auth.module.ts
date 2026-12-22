import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { ReviewLoginController } from './review-login';

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      // 사장님 앱은 오래 로그인해 둔다 (BFF 쿠키 lite_token)
      useFactory: () => ({ secret: process.env.JWT_SECRET, signOptions: { expiresIn: '30d' } }),
    }),
  ],
  controllers: [AuthController, ReviewLoginController],
  providers: [AuthService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AuthModule {}
