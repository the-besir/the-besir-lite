import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { assertEnv } from './common/env';
import { StorageService } from './files/storage.service';

async function bootstrap() {
  assertEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Cloudtype · Vercel 프록시 뒤에서 실제 접속 IP
  app.set('trust proxy', true);
  // 맥미니가 리뷰 · 배달앱 주문(한 달치)을 한 번에 많이 보내고, 실패 스크린샷 · 캡차 그림이 붙는다
  app.useBodyParser('json', { limit: '20mb' });
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: [process.env.APP_URL, process.env.ADMIN_URL].filter((o): o is string => !!o),
    credentials: true,
  });
  // S3 가 없을 때 로컬 업로드 파일 (개발용)
  app.useStaticAssets(StorageService.localDir(), { prefix: '/uploads' });
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 16080);
}
void bootstrap();
