import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  ConcurrencyStrategy,
  Lab1BenchmarkResult,
  Lab1ProgressEvent,
} from '@lab/shared';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { MetricsGateway } from '../metrics/metrics.gateway';
import { SimulateCouponDto } from './dto/simulate-coupon.dto';
import { CouponStrategy } from './strategies/coupon-strategy.interface';
import { NaiveCouponStrategy } from './strategies/naive.strategy';
import { OptimisticLockStrategy } from './strategies/optimistic-lock.strategy';
import { PessimisticLockStrategy } from './strategies/pessimistic-lock.strategy';
import { RedisLuaStrategy } from './strategies/redis-lua.strategy';
import { BullmqQueueStrategy } from './strategies/bullmq-queue.strategy';

@Injectable()
export class LoadGeneratorService {
  // 전략 Enum → 실제 구현체 매핑 테이블 (Strategy Pattern + DI)
  private readonly strategyMap: Map<ConcurrencyStrategy, CouponStrategy>;

  // 이번 서버 세션에서 실행된 전략별 벤치마크 결과 누적 저장 (최대 20건)
  private benchmarks: Lab1BenchmarkResult[] = [];

  // 동시에 날릴 병렬 요청 수 (MySQL 커넥션 풀 20개의 4배 부하 유발)
  private readonly CONCURRENCY = 80;

  // 시뮬레이션 중복 클릭 방지용 Redis 뮤텍스 키
  private readonly SIM_LOCK_KEY = 'lab1:sim:lock';

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly metrics: MetricsGateway,
    naive: NaiveCouponStrategy,
    optimistic: OptimisticLockStrategy,
    pessimistic: PessimisticLockStrategy,
    redisLua: RedisLuaStrategy,
    bullmqQueue: BullmqQueueStrategy,
  ) {
    // 5개 전략을 Map에 등록해 if/else 없이 O(1)로 조회
    this.strategyMap = new Map<ConcurrencyStrategy, CouponStrategy>([
      [naive.type, naive],
      [optimistic.type, optimistic],
      [pessimistic.type, pessimistic],
      [redisLua.type, redisLua],
      [bullmqQueue.type, bullmqQueue],
    ]);
  }

  // 누적된 전략별 벤치마크 결과 목록 반환
  getBenchmarks(): Lab1BenchmarkResult[] {
    return this.benchmarks;
  }

  // Lab 1 데이터 및 벤치마크 이력 전체 초기화
  async resetAll() {
    this.benchmarks = [];
    await this.prisma.couponIssue.deleteMany();
    await this.prisma.couponEvent.deleteMany();
    await this.redis.client.del(this.SIM_LOCK_KEY);
    this.metrics.emitLog(
      'LAB1',
      'INFO',
      'Lab 1 이벤트·발급 내역·벤치마크 초기화 완료',
    );
    return { ok: true };
  }

  // 핵심: 1,000명 동시 쿠폰 발급 폭격 시뮬레이션 실행
  async runSimulation(dto: SimulateCouponDto): Promise<Lab1BenchmarkResult> {
    const strategy = this.strategyMap.get(dto.strategy);
    if (!strategy) {
      throw new BadRequestException(`지원하지 않는 전략입니다: ${dto.strategy}`);
    }

    // 1. Redis SET NX EX로 동시 시뮬레이션 중복 실행 차단 (60초 TTL)
    const acquired = await this.redis.client.set(
      this.SIM_LOCK_KEY,
      '1',
      'EX',
      60,
      'NX',
    );
    if (!acquired) {
      throw new ConflictException(
        '이미 시뮬레이션이 진행 중입니다. 잠시 후 다시 시도해 주세요.',
      );
    }

    const simulationId = randomUUID();
    const startTime = Date.now();

    try {
      // 2. 이번 실험 전용 쿠폰 이벤트를 MySQL에 새로 생성
      const event = await this.prisma.couponEvent.create({
        data: {
          name: `선착순 쿠폰 (${dto.strategy})`,
          totalStock: dto.stockCount,
          remainingStock: dto.stockCount,
        },
      });

      // 3. 선택된 전략의 사전 준비 실행 (Redis 재고 세팅 등)
      await strategy.prepare(event.id, dto.stockCount);

      this.metrics.emitLog(
        'LAB1',
        'INFO',
        `🚀 [${dto.strategy}] 재고 ${dto.stockCount}장 / ${dto.totalUsers}명 동시 폭격 시작!`,
      );

      // 진행 상황 집계 변수
      let nextIndex = 0;
      let completedRequests = 0;
      let issuedCount = 0;
      let soldOutCount = 0;
      let conflictRetries = 0;
      let errorCount = 0;
      const latencies: number[] = [];
      let lastEmitAt = 0;

      // 진행률 WebSocket 브로드캐스트 헬퍼 (스로틀링 적용)
      const emitProgress = (force = false) => {
        const now = Date.now();
        if (!force && now - lastEmitAt < 100 && completedRequests % 25 !== 0) {
          return;
        }
        lastEmitAt = now;

        const payload: Lab1ProgressEvent = {
          simulationId,
          strategy: dto.strategy,
          totalUsers: dto.totalUsers,
          stockCount: dto.stockCount,
          completedRequests,
          issuedCount,
          soldOutCount,
          conflictRetries,
          errorCount,
          remainingStock: Math.max(0, dto.stockCount - issuedCount),
          elapsedMs: now - startTime,
        };
        this.metrics.emit('lab1:progress', payload);
      };

      // 4. 제한된 동시성 풀(80개 워커)로 totalUsers(1,000명) 요청을 병렬 실행
      const workerCount = Math.min(this.CONCURRENCY, dto.totalUsers);
      const workers = Array.from({ length: workerCount }, async () => {
        while (true) {
          const idx = nextIndex++;
          if (idx >= dto.totalUsers) break;

          const userId = `user-${simulationId.slice(0, 8)}-${idx}`;
          const res = await strategy.issue(event.id, userId, simulationId);

          completedRequests += 1;
          conflictRetries += res.retries;
          latencies.push(res.latencyMs);

          if (res.status === 'ISSUED') issuedCount += 1;
          else if (res.status === 'SOLD_OUT') soldOutCount += 1;
          else errorCount += 1;

          emitProgress(false);
        }
      });

      await Promise.all(workers);

      // 5. 실제 MySQL DB의 최종 진실(Ground Truth)을 직접 조회해 정합성 검증
      const [actualIssuedCount, finalEvent] = await Promise.all([
        this.prisma.couponIssue.count({
          where: { eventId: event.id, simulationId },
        }),
        this.prisma.couponEvent.findUnique({
          where: { id: event.id },
          select: { remainingStock: true },
        }),
      ]);

      const actualRemaining = finalEvent?.remainingStock ?? 0;
      const elapsedMs = Math.max(1, Date.now() - startTime);

      // 6. 평균 지연시간 & P95 지연시간 & TPS 계산
      latencies.sort((a, b) => a - b);
      const avgLatencyMs = latencies.length
        ? Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length)
        : 0;
      const p95Index = Math.min(
        latencies.length - 1,
        Math.floor(latencies.length * 0.95),
      );
      const p95LatencyMs = latencies[p95Index] ?? 0;
      const tps = Math.round((dto.totalUsers / (elapsedMs / 1000)) * 10) / 10;

      // 정확히 목표 재고만큼만 발급되고 남은 재고가 0이어야 정합성 통과!
      const isIntegrityValid =
        actualIssuedCount === dto.stockCount && actualRemaining === 0;

      const result: Lab1BenchmarkResult = {
        simulationId,
        strategy: dto.strategy,
        totalUsers: dto.totalUsers,
        stockCount: dto.stockCount,
        completedRequests,
        issuedCount: actualIssuedCount,
        soldOutCount,
        conflictRetries,
        errorCount,
        remainingStock: actualRemaining,
        elapsedMs,
        finishedAt: new Date().toISOString(),
        tps,
        avgLatencyMs,
        p95LatencyMs,
        isIntegrityValid,
      };

      // 최근 20건 벤치마크 누적 보관
      this.benchmarks = [result, ...this.benchmarks].slice(0, 20);

      // 완료 이벤트 및 실시간 터미널 로그 브로드캐스트
      this.metrics.emit('lab1:progress', result);
      this.metrics.emit('lab1:done', result);
      this.metrics.emitLog(
        'LAB1',
        isIntegrityValid ? 'SUCCESS' : 'ERROR',
        isIntegrityValid
          ? `✅ [${dto.strategy}] 정합성 통과! 발급 ${actualIssuedCount}/${dto.stockCount}장 (${elapsedMs}ms, ${tps} TPS)`
          : `🚨 [${dto.strategy}] 정합성 붕괴(Race Condition)! 목표 ${dto.stockCount}장 중 ${actualIssuedCount}장 발급됨 (남은재고: ${actualRemaining})`,
      );

      return result;
    } finally {
      // 정상 완료든 예외 발생이든 반드시 Redis 시뮬레이션 락 해제
      await this.redis.client.del(this.SIM_LOCK_KEY);
    }
  }
}
