import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';

// Lab 1 대기열 큐 이름 상수 (Producer와 Consumer가 동일하게 참조)
export const COUPON_QUEUE_NAME = 'coupon-issue';

// BullMQ 작업(Job)에 실어 보낼 데이터 규격
export interface CouponJobData {
  eventId: string;
  userId: string;
  simulationId: string;
}

// Redis 원자적 재고 차감 Lua 스크립트 (워커 5개가 동시에 실행해도 100% 정합성 보장)
const WORKER_DECR_LUA = `
  local stock = tonumber(redis.call('GET', KEYS[1]) or '0')
  if stock <= 0 then
    return 0
  end
  redis.call('DECR', KEYS[1])
  return 1
`;

// BullMQ 워커: 동시에 최대 5개 작업만 처리해 MySQL 부하를 일정하게 평탄화(Load Leveling)
@Processor(COUPON_QUEUE_NAME, { concurrency: 5 })
export class CouponQueueProcessor extends WorkerHost {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {
    super();
  }

  // 큐에서 작업 1건을 꺼낼 때마다 자동 실행되는 핵심 처리 메서드
  async process(job: Job<CouponJobData>): Promise<'ISSUED' | 'SOLD_OUT'> {
    const { eventId, userId, simulationId } = job.data;
    const stockKey = `lab1:coupon:${eventId}:queue:stock`;

    // 1. Redis에서 남은 재고를 원자적으로 확인 및 차감
    const ok = Number(
      await this.redis.client.eval(WORKER_DECR_LUA, 1, stockKey),
    );

    // 재고가 0이면 MySQL에 접근하지 않고 즉시 품절 반환
    if (ok <= 0) {
      return 'SOLD_OUT';
    }

    // 2. 당첨된 건만 MySQL에 영구 기록 (실패 시 Redis 재고 원복)
    try {
      await this.prisma.$transaction([
        this.prisma.couponEvent.update({
          where: { id: eventId },
          data: { remainingStock: { decrement: 1 } },
        }),
        this.prisma.couponIssue.create({
          data: {
            eventId,
            userId,
            simulationId,
            strategy: 'BULLMQ_QUEUE',
          },
        }),
      ]);
      return 'ISSUED';
    } catch (error) {
      await this.redis.client.incr(stockKey);
      throw error;
    }
  }
}
