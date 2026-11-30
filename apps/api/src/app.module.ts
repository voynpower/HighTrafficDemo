import { Module } from '@nestjs/common';
import {ConfigModule, ConfigService} from '@nestjs/config'
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import {BullModule} from '@nestjs/bullmq';
import { HealthController } from './health/health.controller';
import { MetricsModule } from './metrics/metrics.module';
import { Lab1Module } from './lab1/lab1.module';

@Module({
  imports: [
    // 1. .env 환경 변수 전역 로딩
    ConfigModule.forRoot({isGlobal: true}),
    // 2. BullMQ 비동기 작업 큐 전역 설정 (.env 로딩 후 Redis 호스트/포트를 동적으로 주입)
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('REDIS_HOST', '127.0.0.1'),
          port: Number(config.get<string>('REDIS_PORT', '6379')),
        },
      }),
    }),
    // 3. 전역 모듈 등록
    PrismaModule,
    RedisModule,
    MetricsModule,
    Lab1Module,
  ],
  // GET /api/health 라우트 등록
  controllers: [HealthController],
  providers: [],
})
export class AppModule {}
