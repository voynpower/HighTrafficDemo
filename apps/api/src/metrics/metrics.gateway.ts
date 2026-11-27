
// NestJS의 Logger와 모듈 생명주기 인터페이스 가져오기
import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

// NestJS WebSocket 관련 데코레이터와 생명주기 인터페이스 가져오기
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';

// Socket.IO 서버와 클라이언트 타입 가져오기
import { Server, Socket } from 'socket.io';

// 고유한 ID(UUID)를 생성하기 위한 Node.js 모듈
import { randomUUID } from 'crypto';

// Node.js Event Loop 지연 시간을 측정하기 위한 모듈
import { IntervalHistogram, monitorEventLoopDelay } from 'perf_hooks';

// 프론트엔드와 백엔드가 함께 사용하는 데이터 타입 가져오기
import { ServerMetricsTick, SystemLogEvent } from '@lab/shared';

// Socket.IO WebSocket 게이트웨이 선언
// React 프론트엔드(5173 포트)의 CORS 요청 허용
@WebSocketGateway({
  cors: {
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
  },
})
export class MetricsGateway
  implements
    // NestJS 모듈이 초기화될 때 실행되는 인터페이스
    OnModuleInit,

    // NestJS 모듈이 종료될 때 실행되는 인터페이스
    OnModuleDestroy,

    // WebSocket 클라이언트가 연결될 때 실행되는 인터페이스
    OnGatewayConnection,

    // WebSocket 클라이언트가 연결 해제될 때 실행되는 인터페이스
    OnGatewayDisconnect
{
  // NestJS가 실제 Socket.IO 서버 인스턴스를 주입
  // !는 초기화 시점에 값이 할당된다는 것을 TypeScript에 알려줌
  @WebSocketServer()
  private server!: Server;

  // MetricsGateway에서 사용할 로거 생성
  private readonly logger = new Logger(MetricsGateway.name);

  // Node.js Event Loop 지연 시간을 측정하는 히스토그램 생성
  // resolution: 20은 약 20ms 간격으로 지연 시간을 측정한다는 의미
  private readonly eventLoopHistogram: IntervalHistogram =
    monitorEventLoopDelay({ resolution: 20 });

  // 주기적으로 메트릭을 전송하는 타이머
  private timer: NodeJS.Timeout | null = null;

  // 현재 처리 중인 HTTP 요청 개수
  private activeHttpRequests = 0;

  // BullMQ Queue 통계를 가져오는 함수
  // 다른 모듈에서 함수를 등록하면 해당 함수를 통해 큐 상태를 가져옴
  private queueStatsProvider?: () => Promise<ServerMetricsTick['queues']>;

  // NestJS 모듈이 초기화될 때 자동 실행
  onModuleInit() {
    // Event Loop 지연 시간 측정 시작
    this.eventLoopHistogram.enable();

    // 250ms마다 메트릭을 수집하고 WebSocket으로 전송
    // 250ms = 0.25초, 즉 1초에 약 4번 실행
    this.timer = setInterval(() => {
      // 비동기 메서드를 실행하되 반환되는 Promise를 기다리지는 않음
      void this.broadcastMetrics();
    }, 250);
  }

  // NestJS 모듈이 종료될 때 자동 실행
  onModuleDestroy() {
    // 타이머가 존재하면
    if (this.timer) {
      // 반복 실행 중인 타이머 종료
      clearInterval(this.timer);

      // 타이머 변수를 null로 초기화
      this.timer = null;
    }

    // Event Loop 지연 시간 측정 중지
    this.eventLoopHistogram.disable();
  }

  // WebSocket 클라이언트가 서버에 연결되면 실행
  handleConnection(client: Socket) {
    // 연결된 클라이언트의 고유 ID 출력
    this.logger.log(`Client connected: ${client.id}`);
  }

  // WebSocket 클라이언트가 연결을 해제하면 실행
  handleDisconnect(client: Socket) {
    // 연결 해제된 클라이언트의 ID 출력
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  // 외부 모듈에서 Queue 통계를 가져오는 함수를 등록
  registerQueueStatsProvider(
    // 등록할 함수는 Queue 통계 데이터를 Promise로 반환
    provider: () => Promise<ServerMetricsTick['queues']>,
  ) {
    // 전달받은 함수를 멤버 변수에 저장
    this.queueStatsProvider = provider;
  }

  // HTTP 요청이 시작될 때 호출하여 요청 수 증가
  incrementActiveRequests() {
    this.activeHttpRequests += 1;
  }

  // HTTP 요청이 끝날 때 호출하여 요청 수 감소
  decrementActiveRequests() {
    // 요청 수가 0보다 작아지지 않도록 Math.max 사용
    this.activeHttpRequests = Math.max(0, this.activeHttpRequests - 1);
  }

  // 시스템 로그를 WebSocket 클라이언트들에게 전송
  emitLog(
    // 어떤 실험실(Lab)에서 발생한 로그인지
    lab: SystemLogEvent['lab'],

    // 로그의 심각도: info, warn, error 등
    level: SystemLogEvent['level'],

    // 로그에 표시할 메시지
    message: string,
  ) {
    // 프론트엔드로 전송할 로그 데이터 생성
    const payload: SystemLogEvent = {
      // 로그마다 고유한 ID 생성
      id: randomUUID(),

      // 현재 시간을 ISO 8601 형식으로 저장
      timestamp: new Date().toISOString(),

      // 로그가 발생한 실험실 정보
      lab,

      // 로그의 심각도
      level,

      // 로그 메시지
      message,
    };

    // 모든 연결된 WebSocket 클라이언트에게 system:log 이벤트 전송
    // server가 아직 준비되지 않았다면 실행하지 않음
    this.server?.emit('system:log', payload);
  }

  // 이벤트 이름과 데이터를 전달받아 WebSocket으로 전송하는 공통 메서드
  emit(event: string, payload: unknown) {
    // 지정된 이벤트 이름으로 모든 연결된 클라이언트에게 데이터 전송
    this.server?.emit(event, payload);
  }

  // 서버의 각종 메트릭을 수집하고 프론트엔드에 전송하는 메서드
  private async broadcastMetrics() {
    // WebSocket 서버가 아직 준비되지 않았다면 종료
    if (!this.server) return;

    // 현재 Node.js 프로세스의 메모리 사용량 수집
    const mem = process.memoryUsage();

    // Byte 단위를 MB 단위로 변환하는 함수
    // 소수점 첫째 자리까지 반올림
    const toMB = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;

    // Event Loop 지연 시간의 P99 값 계산
    // percentile(99)는 측정된 지연 시간 중 99번째 백분위 값
    // 나노초(ns)를 밀리초(ms)로 변환하기 위해 1,000,000으로 나눔
    const lagMs =
      Math.round((this.eventLoopHistogram.percentile(99) / 1e6) * 10) / 10;

    // 다음 측정을 위해 이전 히스토그램 데이터 초기화
    this.eventLoopHistogram.reset();

    // Queue 통계 수집 함수가 등록되어 있다면 실행
    const queues = this.queueStatsProvider
      // Queue 통계 수집 중 오류가 발생하면 기본값 반환
      ? await this.queueStatsProvider().catch(() => this.defaultQueues())
      // 통계 수집 함수가 등록되지 않았다면 기본값 사용
      : this.defaultQueues();

    // 프론트엔드로 전송할 메트릭 데이터 객체 생성
    const tick: ServerMetricsTick = {
      // 현재 시간을 Unix Timestamp(밀리초)로 저장
      timestamp: Date.now(),

      // 현재 사용 중인 JavaScript Heap 메모리
      heapUsedMB: toMB(mem.heapUsed),

      // 현재 할당된 JavaScript Heap 전체 크기
      heapTotalMB: toMB(mem.heapTotal),

      // Node.js 프로세스가 사용하는 전체 메모리 크기
      // RSS(Resident Set Size)
      rssMB: toMB(mem.rss),

      // Event Loop 지연 시간 P99
      // 유효하지 않은 숫자라면 0으로 처리
      eventLoopLagMs: Number.isFinite(lagMs) ? lagMs : 0,

      // 현재 처리 중인 HTTP 요청 수
      activeHttpRequests: this.activeHttpRequests,

      // BullMQ Queue 통계
      queues,
    };

    // metrics:tick 이벤트로 모든 연결된 클라이언트에게 메트릭 전송
    this.server.emit('metrics:tick', tick);
  }

  // Queue 통계를 가져올 수 없을 때 사용하는 기본값 반환 메서드
  private defaultQueues(): ServerMetricsTick['queues'] {
    return {
      // 쿠폰 발급 대기 중인 작업 수
      couponWaiting: 0,

      // 쿠폰 발급 처리 중인 작업 수
      couponActive: 0,

      // Webhook 대기 중인 작업 수
      webhookWaiting: 0,

      // Webhook 지연 중인 작업 수
      webhookDelayed: 0,

      // Webhook 실패한 작업 수
      webhookFailed: 0,
    };
  }
}
