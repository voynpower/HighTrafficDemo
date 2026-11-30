
// NestJS에서 사용하는 HTTP 예외 클래스와 Injectable 데코레이터를 가져옴
import {
  BadRequestException, // 잘못된 요청이 들어왔을 때 HTTP 400 예외 발생
  ConflictException,  // 이미 시뮬레이션이 실행 중일 때 HTTP 409 예외 발생
  Injectable,          // 이 클래스를 NestJS DI 컨테이너에 등록
} from '@nestjs/common';

// 매번 고유한 UUID를 생성하기 위한 Node.js 내장 모듈
import { randomUUID } from 'crypto';

// Frontend와 Backend가 공통으로 사용하는 타입을 가져옴
import {
  ConcurrencyStrategy,  // 5가지 동시성 제어 전략을 정의한 Enum
  Lab1BenchmarkResult,  // 시뮬레이션 최종 벤치마크 결과 타입
  Lab1ProgressEvent,    // 시뮬레이션 진행 상황을 전달하는 타입
} from '@lab/shared';

// Prisma를 통해 MySQL 데이터베이스에 접근하는 서비스
import { PrismaService } from '../prisma/prisma.service';

// Redis 서버에 접근하는 서비스
import { RedisService } from '../redis/redis.service';

// Socket.IO를 통해 Frontend에 실시간 데이터를 전달하는 Gateway
import { MetricsGateway } from '../metrics/metrics.gateway';

// Frontend에서 전달된 시뮬레이션 요청 데이터의 유효성을 검증하는 DTO
import { SimulateCouponDto } from './dto/simulate-coupon.dto';

// 모든 쿠폰 발급 전략이 공통으로 구현해야 하는 인터페이스
import { CouponStrategy } from './strategies/coupon-strategy.interface';

// 5가지 쿠폰 발급 전략의 실제 구현 클래스
import { NaiveCouponStrategy } from './strategies/naive.strategy';
import { OptimisticLockStrategy } from './strategies/optimistic-lock.strategy';
import { PessimisticLockStrategy } from './strategies/pessimistic-lock.strategy';
import { RedisLuaStrategy } from './strategies/redis-lua.strategy';
import { BullmqQueueStrategy } from './strategies/bullmq-queue.strategy';

// NestJS DI 컨테이너가 관리하는 서비스 클래스로 등록
@Injectable()
export class LoadGeneratorService {

  // 전략 Enum을 Key로, 실제 쿠폰 전략 객체를 Value로 저장하는 Map
  // 예: REDIS_LUA → RedisLuaStrategy 객체
  // Map을 사용하면 여러 if/else 없이 원하는 전략을 조회할 수 있음
  private readonly strategyMap: Map<ConcurrencyStrategy, CouponStrategy>;

  // 현재 서버가 실행되는 동안 생성된 벤치마크 결과를 메모리에 저장
  // 배열에는 최대 20개의 최근 결과만 보관
  private benchmarks: Lab1BenchmarkResult[] = [];

  // 동시에 실행할 Worker의 최대 개수
  // 1,000개 요청을 한 번에 실행하지 않고 최대 80개씩 병렬 처리
  private readonly CONCURRENCY = 80;

  // 시뮬레이션이 중복 실행되지 않도록 Redis에서 사용할 Lock Key
  private readonly SIM_LOCK_KEY = 'lab1:sim:lock';

  // 생성자: NestJS가 필요한 서비스와 전략 객체를 자동으로 주입
  constructor(
    // MySQL 데이터베이스 접근을 담당하는 Prisma 서비스
    private readonly prisma: PrismaService,

    // Redis 서버 접근을 담당하는 Redis 서비스
    private readonly redis: RedisService,

    // Socket.IO 실시간 통신을 담당하는 Gateway
    private readonly metrics: MetricsGateway,

    // 첫 번째 쿠폰 발급 전략 객체
    naive: NaiveCouponStrategy,

    // 두 번째 쿠폰 발급 전략 객체
    optimistic: OptimisticLockStrategy,

    // 세 번째 쿠폰 발급 전략 객체
    pessimistic: PessimisticLockStrategy,

    // 네 번째 쿠폰 발급 전략 객체
    redisLua: RedisLuaStrategy,

    // 다섯 번째 쿠폰 발급 전략 객체
    bullmqQueue: BullmqQueueStrategy,
  ) {

    // 5가지 전략을 Map에 등록
    // Key는 전략 종류(Enum), Value는 해당 전략의 실제 객체
    this.strategyMap = new Map<ConcurrencyStrategy, CouponStrategy>([
      [naive.type, naive],
      [optimistic.type, optimistic],
      [pessimistic.type, pessimistic],
      [redisLua.type, redisLua],
      [bullmqQueue.type, bullmqQueue],
    ]);
  }

  // 현재 메모리에 저장된 벤치마크 결과 목록을 반환
  getBenchmarks(): Lab1BenchmarkResult[] {
    return this.benchmarks;
  }

  // Lab 1의 쿠폰 이벤트, 발급 내역, 벤치마크 기록을 초기화
  async resetAll() {

    // 메모리에 저장된 벤치마크 결과를 빈 배열로 초기화
    this.benchmarks = [];

    // MySQL coupon_issues 테이블의 모든 발급 내역 삭제
    await this.prisma.couponIssue.deleteMany();

    // MySQL coupon_events 테이블의 모든 이벤트 삭제
    await this.prisma.couponEvent.deleteMany();

    // Redis에 저장된 시뮬레이션 Lock Key 삭제
    await this.redis.client.del(this.SIM_LOCK_KEY);

    // 초기화 완료 로그를 Frontend에 전달
    this.metrics.emitLog(
      'LAB1',
      'INFO',
      'Lab 1 이벤트·발급 내역·벤치마크 초기화 완료',
    );

    // 초기화 성공 결과 반환
    return { ok: true };
  }

  // Lab 1의 핵심 메서드
  // 선택한 전략으로 여러 사용자의 쿠폰 발급 요청을 시뮬레이션
  async runSimulation(dto: SimulateCouponDto): Promise<Lab1BenchmarkResult> {

    // Frontend에서 전달된 전략 종류를 Key로 사용해 Map에서 실제 전략 객체 조회
    const strategy = this.strategyMap.get(dto.strategy);

    // Map에서 해당 전략을 찾지 못했다면 잘못된 요청이므로 HTTP 400 예외 발생
    if (!strategy) {
      throw new BadRequestException(
        `지원하지 않는 전략입니다: ${dto.strategy}`,
      );
    }

    // Redis SET 명령으로 시뮬레이션 Lock 획득 시도
    const acquired = await this.redis.client.set(
      this.SIM_LOCK_KEY, // Lock으로 사용할 Redis Key
      '1',               // Key에 저장할 값
      'EX',              // 만료 시간을 초 단위로 설정
      60,                // 60초 후 자동 만료
      'NX',              // Key가 존재하지 않을 때만 생성
    );

    // Lock 획득에 실패했다면 이미 다른 시뮬레이션이 실행 중이라는 의미
    if (!acquired) {
      throw new ConflictException(
        '이미 시뮬레이션이 진행 중입니다. 잠시 후 다시 시도해 주세요.',
      );
    }

    // 이번 시뮬레이션을 구분하기 위한 고유 UUID 생성
    const simulationId = randomUUID();

    // 시뮬레이션 시작 시각을 밀리초 단위로 기록
    const startTime = Date.now();

    // try 블록: 시뮬레이션 실행 중 발생할 수 있는 예외를 처리하고
    // finally에서 Redis Lock을 해제하도록 구성
    try {

      // 1. 이번 시뮬레이션에서 사용할 쿠폰 이벤트를 MySQL에 생성
      const event = await this.prisma.couponEvent.create({
        data: {
          // 이벤트 이름에 선택한 전략 이름을 포함
          name: `선착순 쿠폰 (${dto.strategy})`,

          // 최초 쿠폰 재고 수량
          totalStock: dto.stockCount,

          // 현재 남은 쿠폰 재고도 최초 재고와 동일하게 설정
          remainingStock: dto.stockCount,
        },
      });

      // 2. 선택한 전략의 사전 준비 메서드 실행
      // Redis 기반 전략이라면 Redis 재고 Key 등을 준비
      await strategy.prepare(event.id, dto.stockCount);

      // 시뮬레이션 시작 로그를 Frontend에 전달
      this.metrics.emitLog(
        'LAB1',
        'INFO',
        `🚀 [${dto.strategy}] 재고 ${dto.stockCount}장 / ${dto.totalUsers}명 동시 폭격 시작!`,
      );

      // -------------------------------
      // 시뮬레이션 진행 상황을 집계하는 변수
      // -------------------------------

      // 다음에 처리할 사용자 요청의 인덱스
      // Worker들이 공유하면서 다음 작업 번호를 가져감
      let nextIndex = 0;

      // 지금까지 완료된 전체 요청 수
      let completedRequests = 0;

      // 발급 성공 요청 수
      let issuedCount = 0;

      // 재고 부족으로 발급에 실패한 요청 수
      let soldOutCount = 0;

      // Optimistic Lock 등의 전략에서 발생한 재시도 횟수
      let conflictRetries = 0;

      // 예외 등으로 정상 처리되지 못한 요청 수
      let errorCount = 0;

      // 각 요청의 처리 시간을 밀리초 단위로 저장하는 배열
      // 나중에 평균 지연시간과 P95 지연시간을 계산하는 데 사용
      const latencies: number[] = [];

      // 마지막으로 Socket.IO 진행 상황을 전송한 시각
      // 너무 잦은 이벤트 전송을 방지하기 위해 사용
      let lastEmitAt = 0;

      // -------------------------------
      // Socket.IO 진행 상황 전송 함수
      // -------------------------------

      // force가 true이면 시간 간격 조건을 무시하고 전송
      const emitProgress = (force = false) => {

        // 현재 시각을 밀리초 단위로 가져옴
        const now = Date.now();

        // 강제 전송이 아니면서
        // 마지막 전송 후 100ms가 지나지 않았고
        // 완료 요청 수도 25의 배수가 아니라면 전송하지 않음
        if (
          !force &&
          now - lastEmitAt < 100 &&
          completedRequests % 25 !== 0
        ) {
          return;
        }

        // 마지막 전송 시각 갱신
        lastEmitAt = now;

        // Frontend로 전송할 진행 상황 데이터 생성
        const payload: Lab1ProgressEvent = {

          // 이번 시뮬레이션의 고유 ID
          simulationId,

          // 현재 사용 중인 동시성 제어 전략
          strategy: dto.strategy,

          // 전체 사용자 요청 수
          totalUsers: dto.totalUsers,

          // 최초 쿠폰 재고 수량
          stockCount: dto.stockCount,

          // 현재까지 완료된 요청 수
          completedRequests,

          // 현재까지 발급 성공한 수량
          issuedCount,

          // 재고 부족으로 발급하지 못한 요청 수
          soldOutCount,

          // 동시성 충돌 등으로 재시도한 횟수
          conflictRetries,

          // 오류가 발생한 요청 수
          errorCount,

          // 메모리 집계 기준으로 계산한 예상 잔여 재고
          // 음수가 되지 않도록 Math.max(0, ...) 사용
          remainingStock: Math.max(0, dto.stockCount - issuedCount),

          // 시뮬레이션 시작 후 현재까지 경과한 시간
          elapsedMs: now - startTime,
        };

        // lab1:progress 이벤트를 통해 Frontend에 진행 상황 전송
        this.metrics.emit('lab1:progress', payload);
      };

      // -------------------------------
      // 3. 제한된 동시성 Worker 생성
      // -------------------------------

      // 전체 사용자 수와 최대 동시 실행 수 80 중 작은 값을 선택
      // 예: 사용자 1,000명 → Worker 80개
      // 예: 사용자 20명 → Worker 20개
      const workerCount = Math.min(
        this.CONCURRENCY,
        dto.totalUsers,
      );

      // workerCount만큼 비동기 Worker 함수를 생성
      const workers = Array.from(
        { length: workerCount },
        async () => {

          // 각 Worker는 처리할 작업이 남아 있는 동안 반복 실행
          while (true) {

            // 현재 인덱스를 가져오고 다음 요청을 위해 1 증가
            const idx = nextIndex++;

            // 인덱스가 전체 사용자 수 이상이면 더 이상 작업이 없으므로 종료
            if (idx >= dto.totalUsers) break;

            // 이번 시뮬레이션에서 사용할 사용자 고유 ID 생성
            // simulationId 앞 8자리와 사용자 인덱스를 조합
            const userId = `user-${simulationId.slice(0, 8)}-${idx}`;

            // 선택된 전략의 issue 메서드를 호출해 쿠폰 발급 시도
            // 각 Worker는 이 작업이 끝날 때까지 await로 대기
            const res = await strategy.issue(
              event.id,
              userId,
              simulationId,
            );

            // 요청 하나가 처리 완료되었으므로 완료 수 증가
            completedRequests += 1;

            // 해당 요청에서 발생한 재시도 횟수를 전체 값에 누적
            conflictRetries += res.retries;

            // 해당 요청의 처리 시간을 배열에 저장
            latencies.push(res.latencyMs);

            // 발급 결과에 따라 각 카운터 증가
            if (res.status === 'ISSUED') {
              issuedCount += 1;
            } else if (res.status === 'SOLD_OUT') {
              soldOutCount += 1;
            } else {
              // ISSUED와 SOLD_OUT이 아닌 결과는 ERROR로 집계
              errorCount += 1;
            }

            // 현재까지의 진행 상황을 Frontend에 전송
            emitProgress(false);
          }
        },
      );

      // 생성한 모든 Worker가 작업을 마칠 때까지 기다림
      // Promise.all은 모든 Promise가 완료되어야 다음 코드로 이동
      await Promise.all(workers);

      // -------------------------------
      // 4. 실제 MySQL 데이터로 정합성 검증
      // -------------------------------

      // MySQL에서 실제 쿠폰 발급 수와 최종 잔여 재고를 동시에 조회
      const [actualIssuedCount, finalEvent] = await Promise.all([

        // 이번 이벤트와 시뮬레이션 ID에 해당하는 실제 발급 행 수 조회
        this.prisma.couponIssue.count({
          where: {
            eventId: event.id,
            simulationId,
          },
        }),

        // 해당 쿠폰 이벤트의 실제 잔여 재고 조회
        this.prisma.couponEvent.findUnique({
          where: {
            id: event.id,
          },

          // 전체 이벤트 데이터가 아닌 remainingStock만 조회
          select: {
            remainingStock: true,
          },
        }),
      ]);

      // 조회한 이벤트가 없다면 잔여 재고를 0으로 처리
      const actualRemaining = finalEvent?.remainingStock ?? 0;

      // 전체 경과 시간 계산
      // 0으로 나누는 문제를 방지하기 위해 최소 1ms 보장
      const elapsedMs = Math.max(1, Date.now() - startTime);

      // -------------------------------
      // 5. 성능 지표 계산
      // -------------------------------

      // 지연시간을 오름차순으로 정렬
      // P95 지연시간을 계산하기 위해 필요
      latencies.sort((a, b) => a - b);

      // 평균 지연시간 계산
      const avgLatencyMs = latencies.length
        ? Math.round(
            latencies.reduce((sum, v) => sum + v, 0) /
              latencies.length,
          )
        : 0;

      // P95 지연시간의 배열 인덱스 계산
      // 예: 1,000건이면 floor(1,000 * 0.95) = 950
      const p95Index = Math.min(
        latencies.length - 1,
        Math.floor(latencies.length * 0.95),
      );

      // 정렬된 배열에서 P95에 해당하는 지연시간 가져오기
      // 배열이 비어 있으면 0 반환
      const p95LatencyMs = latencies[p95Index] ?? 0;

      // TPS(Transaction Per Second) 계산
      // 전체 요청 수를 실제 경과 시간(초)으로 나눈 뒤 소수점 첫째 자리까지 반올림
      const tps =
        Math.round(
          (dto.totalUsers / (elapsedMs / 1000)) * 10,
        ) / 10;

      // -------------------------------
      // 6. 데이터 정합성 최종 판정
      // -------------------------------

      // 실제 발급 수가 최초 재고와 같고
      // 실제 잔여 재고가 0이어야 정합성 통과
      const isIntegrityValid =
        actualIssuedCount === dto.stockCount &&
        actualRemaining === 0;

      // -------------------------------
      // 7. 최종 벤치마크 결과 객체 생성
      // -------------------------------

      const result: Lab1BenchmarkResult = {

        // 이번 시뮬레이션의 고유 ID
        simulationId,

        // 사용한 동시성 제어 전략
        strategy: dto.strategy,

        // 전체 사용자 요청 수
        totalUsers: dto.totalUsers,

        // 최초 쿠폰 재고 수량
        stockCount: dto.stockCount,

        // 실제 완료된 요청 수
        completedRequests,

        // 메모리 카운터가 아닌 실제 MySQL에서 조회한 발급 수
        issuedCount: actualIssuedCount,

        // 재고 부족으로 실패한 요청 수
        soldOutCount,

        // 전체 재시도 횟수
        conflictRetries,

        // 오류가 발생한 요청 수
        errorCount,

        // MySQL에서 조회한 실제 잔여 재고
        remainingStock: actualRemaining,

        // 전체 시뮬레이션 소요 시간
        elapsedMs,

        // 시뮬레이션 종료 시각을 ISO 문자열로 저장
        finishedAt: new Date().toISOString(),

        // 초당 처리 요청 수
        tps,

        // 평균 지연시간
        avgLatencyMs,

        // P95 지연시간
        p95LatencyMs,

        // 데이터 정합성 검증 결과
        isIntegrityValid,
      };

      // -------------------------------
      // 8. 최근 벤치마크 결과 최대 20건 저장
      // -------------------------------

      // 새 결과를 배열 맨 앞에 추가
      // slice(0, 20)으로 가장 최근 결과 20건만 유지
      this.benchmarks = [
        result,
        ...this.benchmarks,
      ].slice(0, 20);

      // -------------------------------
      // 9. 시뮬레이션 완료 이벤트 전송
      // -------------------------------

      // 마지막 진행 상황을 최종 결과로 업데이트
      this.metrics.emit('lab1:progress', result);

      // 시뮬레이션 완료 이벤트 전송
      this.metrics.emit('lab1:done', result);

      // 정합성 검증 결과에 따라 로그 레벨을 결정하고 로그 전송
      this.metrics.emitLog(
        'LAB1',

        // 정합성이 맞으면 SUCCESS, 아니면 ERROR
        isIntegrityValid ? 'SUCCESS' : 'ERROR',

        // 정합성 통과 여부에 따라 다른 메시지를 출력
        isIntegrityValid
          ? `✅ [${dto.strategy}] 정합성 통과! 발급 ${actualIssuedCount}/${dto.stockCount}장
              (${elapsedMs}ms, ${tps} TPS)`
          : `🚨 [${dto.strategy}] 정합성 붕괴(Race Condition)! 목표 ${dto.stockCount}장 중
              ${actualIssuedCount}장 발급됨 (남은재고: ${actualRemaining})`,
      );

      // 최종 벤치마크 결과를 Controller로 반환
      return result;

    } finally {

      // 시뮬레이션이 정상적으로 끝나거나 예외가 발생해도 실행
      // Redis에 저장된 시뮬레이션 Lock Key 삭제
      await this.redis.client.del(this.SIM_LOCK_KEY);
    }
  }
}
