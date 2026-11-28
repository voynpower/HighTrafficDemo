import { Injectable } from '@nestjs/common';
import { ConcurrencyStrategy } from '@lab/shared';
import { PrismaService } from '../../prisma/prisma.service';
import {
    CouponIssueResult,
    CouponStrategy,
} from './coupon-strategy.interface';

@Injectable()
export class OptimisticLockStrategy implements CouponStrategy {
    // 이 클래스가 담당하는 전략 식별자: Level 1 (낙관적 락)
    readonly type = ConcurrencyStrategy.OPTIMISTIC;

    // 충돌 발생 시 최대 재시도 횟수 (무한 푸프 방지)
    private readonly MAX_RETRIES = 25;

    constructor(private readonly prisma: PrismaService) {}

    // 낙관적 락은 MySQL version 컬럼만 사용하므로 Redis 사전 준비 불필요
    async prepare(): Promise<void>{}

    // 유저 1명의 쿠폰 발급 시도 (version 비교 후 충돌 시 트랜잭션 바깥에서 재시도)
    async issue(
        eventId: string, 
        userId: string, 
        simulationId: string,
    ): Promise<CouponIssueResult> {
        const start = Date.now();
        // 충돌로 인해 재시도한 누적 횟수 (대시보드에 표시할 핵심 지표!)
        let retries = 0;

        // ⚠️ 중요: MySQL REPEATABLE READ 스냅샷 함정을 피하기 위해
        // 재시도 루프는 반드시 $transaction 바깥에 위치해야 매번 최신 version을 읽음
        for(let attempt = 0; attempt < this.MAX_RETRIES; attempt++) {
            try {
                // 1. 현재 남은 재고와 version 번호를 함께 조회
                const event = await this.prisma.couponEvent.findUnique({
                    where: {id:eventId},
                    select: {remainingStock: true, version: true}
                });

                // 재고가 0이하이면 즉시 품절 반환
                if(!event || event.remainingStock <= 0) {
                    return {
                        status: 'SOLD_OUT',
                        retries,
                        latencyMs: Date.now() - start,
                    };
                }

                // 2. 단일 트랜잭션 안에서 version 조건부 업데이트 + 발급 이력 저장을 원자적으로 처리
                const updated = await this.prisma.$transaction(async (tx) => {
                    // 내가 읽은 version과 일치하고 재고가 1 이상일 때만 -1 차감 및 version +1 증가
                    const result = await tx.couponEvent.updateMany({
                        where: {
                            id: eventId,
                            version: event.version,
                            remainingStock: {gt: 0}, // gt = greate than
                        },
                        data: {
                            remainingStock: {decrement: 1},
                            version: {increment: 1},
                        },
                    });

                    // count === 0이면 그사이 다른 요청이 먼저 version을 바꿔버림 → 충돌!
                    if(result.count === 0)
                        return false;

                    // version 선점에 성공한 요청만 쿠폰 발급 이력 저장
                    await tx.couponIssue.create({
                        data: {
                            eventId,
                            userId,
                            simulationId,
                            strategy: 'OPTIMISTIC'
                        },
                    });
                    return true
                });

                // 발급 성공 시 즉시 결과 반환
                if(updated) {
                    return {
                        status: 'ISSUED',
                        retries,
                        latencyMs: Date.now() - start,
                    };
                }

                // 3. 충돌 발생: 재시도 카운트 증가 후 랜덤 지터(5~25ms) 대기해 동시 재충돌 완화
                retries += 1;
                const jitterMs = 5 + Math.floor(Math.random() * 20);
                await new Promise((resolve) => setTimeout(resolve, jitterMs));
            } catch {
                return {
                    status: 'ERROR',
                    retries,
                    latencyMs: Date.now() - start,
                };
            }
        }

        // 최대 재시도 횟수(25회)를 모두 소진한 경우 에러 반환
        return {
            status: 'ERROR',
            retries,
            latencyMs: Date.now() - start,
        };
    }
}