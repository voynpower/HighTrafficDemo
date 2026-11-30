import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { Lab1Controller } from './lab1.controller';
import { LoadGeneratorService } from './load-generator.service';
import { NaiveCouponStrategy } from './strategies/naive.strategy';
import { OptimisticLockStrategy } from './strategies/optimistic-lock.strategy';
import { PessimisticLockStrategy } from './strategies/pessimistic-lock.strategy';
import { RedisLuaStrategy } from './strategies/redis-lua.strategy';
import { BullmqQueueStrategy } from './strategies/bullmq-queue.strategy';
import {
    COUPON_QUEUE_NAME,
    CouponQueueProcessor,
} from './processors/coupon-queue.processor';

    @Module({
        imports: [
            // Level4 대기열 전략에서 사용할 BullMQ(coupon-issue 등록)
            BullModule.registerQueue({
                name: COUPON_QUEUE_NAME
            }),
        ],
        controllers: [Lab1Controller],
        providers: [
        // 부하 생성 엔진 + 5가지 동시성 전략 + BullMQ 워커 등록
        LoadGeneratorService,
        NaiveCouponStrategy,
        OptimisticLockStrategy,
        PessimisticLockStrategy,
        RedisLuaStrategy,
        BullmqQueueStrategy,
        CouponQueueProcessor,
        ],
    })
    export class Lab1Module{}