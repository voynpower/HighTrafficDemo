import { Injectable } from '@nestjs/common';
    import { ConcurrencyStrategy } from '@lab/shared';
    import { PrismaService } from '../../prisma/prisma.service';
    import {
      CouponIssueResult,
      CouponStrategy,
    } from './coupon-strategy.interface';

    @Injectable()
    export class PessimisticLockStrategy implements CouponStrategy {
      // 이 클래스가 담당하는 전략 식별자: Level 2 (비관적 락)
      readonly type = ConcurrencyStrategy.PESSIMISTIC;

      constructor(private readonly prisma: PrismaService) {}

      // 비관적 락은 MySQL InnoDB Row Lock만 사용하므로 Redis 사전 준비 불필요
      async prepare(): Promise<void> {}

      // 유저 1명의 쿠폰 발급 시도 (SELECT ... FOR UPDATE로 행 잠금 후 순차 차감)
      async issue(
        eventId: string,
        userId: string,
        simulationId: string,
      ): Promise<CouponIssueResult> {
        const start = Date.now();

        try {
          // 트랜잭션 시작: 1,000명 동시 대기 시 타임아웃으로 끊기지 않도록 maxWait/timeout 20초 설정
          const status = await this.prisma.$transaction(
            async (tx) => {
              // 1. PK(id) 기준으로 MySQL InnoDB 배타적 행 락(X-Lock) 획득
              //    다른 트랜잭션은 이 트랜잭션이 커밋될 때까지 여기서 대기(줄 서기)함
              const rows = await tx.$queryRaw<Array<{ remaining_stock: number }>>`
                SELECT remaining_stock
                FROM coupon_events
                WHERE id = ${eventId}
                FOR UPDATE
              `;

              const current = rows[0];
    
              // 이벤트가 없거나 남은 재고가 0 이하이면 즉시 품절 반환 (락 해제됨)
              if (!current || current.remaining_stock <= 0) {
                return 'SOLD_OUT' as const;
              }

              // 2. 락을 독점한 상태에서 안전하게 재고 -1 차감
              await tx.couponEvent.update({
                where: { id: eventId },
                data: { remainingStock: { decrement: 1 } },
              });

              // 3. 쿠폰 발급 이력 저장 (트랜잭션 커밋 시 2번·3번이 함께 확정되고 락 해제)
              await tx.couponIssue.create({
                data: {
                  eventId,
                  userId,
                  simulationId,
                  strategy: 'PESSIMISTIC',
                },
              });

              return 'ISSUED' as const;
            },
            {
              maxWait: 20000,
              timeout: 20000,
            },
          );

          return {
            status,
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