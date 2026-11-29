import { Injectable } from "@nestjs/common";
import { ConcurrencyStrategy } from "@lab/shared";
import { PrismaService } from '../../prisma/prisma.service';
import { CouponIssueResult, CouponStrategy } from "./coupon-strategy.interface";

@Injectable()
export class NaiveCouponStrategy implements CouponStrategy {
    // 이 class가 담당하는 strategy 식별자: Level: 0 (제어 없음)
    readonly type = ConcurrencyStrategy.NAIVE;

    // @Global() PrismaService 주입
    constructor(private readonly prisma: PrismaService) {}

    // NAIVE 전략은 REDIS 같은 사전 준비가 필요 없으므로 빈 메소드 둠
    async prepare(): Promise<void> {}

    // 유저 한명이 쿠폰 발급 시도 (락/transacton 없이 단순 조회 후 차감 -> Race condition 발생!)
    async issue(
        eventId: string, 
        userId: string, 
        simulationId: string
    ): Promise<CouponIssueResult> {
        // 처리 요소 시간 (latency) 측정 시각
        const start = Date.now();

        try {
            // 1. 현재 남은 재고 조회 (락이 없으므로 동시 요청 수백 개가 같은 값을 동시에 읽음!)
            const event = await this.prisma.couponEvent.findUnique({
                where: {id: eventId},
                select: {remainingStock: true}
            });

            // 이벤트가 없거나 제고가 0 이하이면 품절 반환
            if(!event || event.remainingStock <= 0) {
                return {
                    status: 'SOLD_OUT',
                    retries: 0,
                    latencyMs: Date.now() - start,
                };
            }

            // 2. 실제 서비스의 쿠폰 조건 검증·외부 호출 등을 가정한 미세 지연(10ms)
            // 이 틈에 다른 동시 요청들이 위 findUnique를 통과해 Race Condition이 확실히 발생함
            await new Promise((resolving) => setTimeout(resolving, 10));

            // 3. 메모리에서 읽었던 값 기준으로 재고 -1 업데이트 (Lost Update 버그 유발!)
            await this.prisma.couponEvent.update({
                where: {id: eventId},
                data: {remainingStock: event.remainingStock - 1},
            });

            // 4. 쿠폰 발급 이력 저장 (Prisma enum은 문자열 리터럴 'NAIVE'로 안전하게 전달)
            await this.prisma.couponIssue.create({
                data: {
                    eventId,
                    userId,
                    simulationId,
                    strategy: "NAIVE",
                },
            });

            return {
                status: 'ISSUED',
                retries: 0,
                latencyMs: Date.now() - start,
            };
        } catch {
            return {
                status: 'ERROR',
                retries: 0,
                latencyMs: Date.now() - start,
            }
        }
    }
}