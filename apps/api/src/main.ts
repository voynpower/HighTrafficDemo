import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');

  // Frontend(Redis(5173))에서 Backend(3001)로 요청할 수 있도로 Cors 허용
  app.enableCors({
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
  });

  // 전역 요청 검증 파이프 (DTO에 없는 필드는 자동 ㅈ거 + 타입 자동 변환)
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  // Ctrl+C / 배포 재시작시 onModuleDestroy(DB·Redis 정상 종료) 자동 실행
  app.enableShutdownHooks();

  const port = process.env.PORT ?? 3001
  await app.listen(port);
  console.log(`🚀 HighTrafficDemo API running on http://localhost:${port}/api`);
}
bootstrap();
