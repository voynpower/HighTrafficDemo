import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { Queue, QueueEvents } from 'bullmq';
import { ConcurrencyStrategy } from '@lab/shared';
import { RedisService } from '../../redis/redis.service';
import {
  COUPON_QUEUE_NAME,
  CouponJobData,
} from '../processors/coupon-queue.processor';
import {
  CouponIssueResult,
  CouponStrategy,
} from './coupon-strategy.interface';

@Injectable()
export class BullmqQueueStrategy implements CouponStrategy, OnModuleDestroy {
  // 이 클래스가 담당하는 전략 식별자: Level 4 (BullMQ 대기열 큐)
  readonly type = ConcurrencyStrategy.BULLMQ_QUEUE;

  // 워커의 작업 완료 결과를 비동기로 수신하기 위한 BullMQ QueueEvents 리스너
  private readonly queueEvents: QueueEvents;

  constructor(
    @InjectQueue(COUPON_QUEUE_NAME)
    private readonly couponQueue: Queue<CouponJobData>,
    private readonly redis: RedisService,
    private readonly configService: ConfigService,
  ) {
    this.queueEvents = new QueueEvents(COUPON_QUEUE_NAME, {
      connection: {
        host: this.configService.get<string>('REDIS_HOST', '127.0.0.1'),
        port: Number(this.configService.get<string>('REDIS_PORT', '6379')),
      },
    });
  }

  // 서버 종료 시 QueueEvents 연결 안전 해제 (Graceful Shutdown)
  async onModuleDestroy() {
    await this.queueEvents.close();
  }

  // 시뮬레이션 시작 직전: 대기열 큐 정리 + Redis 초기 재고 세팅
  async prepare(eventId: string, stockCount: number): Promise<void> {
    await this.couponQueue.drain();
    await this.redis.client.set(
      `lab1:coupon:${eventId}:queue:stock`,
      String(stockCount),
      'EX',
      3600,
    );
  }

  // 유저 1명의 요청을 대기열에 적재하고, 워커가 순차 처리한 최종 결과를 대기 후 반환
  async issue(
    eventId: string,
    userId: string,
    simulationId: string,
  ): Promise<CouponIssueResult> {
    const start = Date.now();

    try {
      // 1. 대기열(BullMQ)에 작업 추가 (완료/실패 후 자동 삭제해 Redis 메모리 절약)
      const job = await this.couponQueue.add(
        'issue-coupon',
        { eventId, userId, simulationId },
        { removeOnComplete: true, removeOnFail: true },
      );

      // 2. 워커(concurrency: 5)가 순차적으로 처리 완료할 때까지 대기 (최대 30초)
      const result = (await job.waitUntilFinished(
        this.queueEvents,
        30000,
      )) as 'ISSUED' | 'SOLD_OUT';

      return {
        status: result,
        retries: 0,
        latencyMs: Date.now() - start,
      };
    } catch {
      return {
        status: 'ERROR',
        retries: 0,
        latencyMs: Date.now() - start,
      };
    }
  }
}
