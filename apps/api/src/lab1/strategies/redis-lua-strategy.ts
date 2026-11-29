import { Injectable } from "@nestjs/common";
import { ConcurrencyStrategy } from "@prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import { RedisService } from "src/redis/redis.service";
import { 
    CouponIssueResult,
    CouponStrategy
 } from "./coupon-strategy.interface";

// Redis 내부에서 단 1 RTT로 원자적 실행되는 Lua 스크립트
// KEYS[1]: 남은 재고 키 / KEYS[2]: 발급 완료 유저 Set 키 / ARGV[1]: userId
const ISSUE_COUPON_LUA = `
-- 1. 이미 발급받은 유저인지 Set에서 검사
if redis.call('SISMEMBER', KEY[2], AVG[1]) == 1 then
    return 1
end

-- 2. 남은 재고가 0 이하이면 즉시 품절(0) 반환
local stock = tonumber(redis.call('GET', KEYS[1]) or '0')
if stock <= 0 then
    return 0
end

-- 3. 재고 -1 차감과 발급 유저 등록을 끊김 없이 원자적으로 실행 후 성공(1) 반환
redis.call('DECR', KEYS[1])
redis.call('SADD', KEYS[2], ARGV[1])
return
`;

@Injectable()
export class RedisLuaStrategy implements CouponStrategy {
    // 이 클래스가 담당하는 전략 식별자: Level 3 (Redis 원자적 Lua 스크립트)
    readonly type = ConcurrencyStrategy.REDIS_LUA;

    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService
    ) {}

    // Redis 키 네이밍 헬퍼 (이벤트별로 키 격리)
    private stockKey(eventId:string) {
        return `lab1:coupon:${eventId}:stock`
    }

    private userKey(eventId:string) {
        return `lab1:coupon:${eventId}:users`
    }

    // 시뮬레이션 시작 직전 1회 실행: Redis에 초기 재고를 세팅하고 기존 유저 목록을 초기화
    async prepare(eventId: string, stockCount: number): Promise<void> {
        // pipeline으로 두 명령을 한 번의 네트워크 요청으로 묶어 빠르게 실행
        await this.redis.client
            .pipeline()
            .set(this.stockKey(eventId), String(stockCount), 'EX', 3600)
            .del(this.userKey(eventId))
            .exec();
    }

    // 유저 1명의 쿠폰 발급 시도 (Redis Lua로 먼저 100명만 선별 → 당첨자만 MySQL 기록)
    async issue(
        eventId: string, 
        userId: string, 
        simulationId: string
    ): Promise<CouponIssueResult> {
        const start = Date.now();
        const sKey = this.stockKey(eventId);
        const uKey = this.userKey(eventId);

        try {
            // 1. Redis Lua 스크립트 실행 (numkeys = 2: sKey, uKey / argv = userId)
            const luaResult = Number(
                await this.redis.client.eval(ISSUE_COUPON_LUA, 2, sKey, uKey, userId),
            );

            // 재고 소진(0) 또는 중복 요청(-1)이면 MySQL에 단 1번도 접근하지 않고 즉시 종료!
            if(luaResult <= 0) {
                return {
                    status: 'SOLD_OUT',
                    retries: 0,
                    latencyMs: Date.now() - start,
                }
            }

            // 2. Redis 관문을 통과한 딱 100명만 MySQL에 영구 저장
            try {
                await this.prisma.$transaction([
                    this.prisma.couponEvent.update({
                        where: {id:eventId},
                        data: {remainingStock: {decrement: 1}},
                    }),
                    this.prisma.couponIssue.create({
                        data: {
                            eventId,
                            userId,
                            simulationId,
                            strategy: 'REDIS_LUA',
                        },
                    }),
                ]);
            } catch (dbErr) {
                // 3. 보상 트랜잭션: MySQL 저장이 실패하면 차감했던 Redis 재고와 유저 기록을 원복
                await this.redis.client
                    .pipeline()
                    .incr(sKey)
                    .srem(uKey, userId)
                    .exec();
                    throw dbErr;
            }

            return {
                status: 'ISSUED',
                retries: 0,
                latencyMs: Date.now() - start,
            }
        } catch {
            return {
                status: 'ERROR',
                retries: 0,
                latencyMs: Date.now() - start
            }
        }
    }
}