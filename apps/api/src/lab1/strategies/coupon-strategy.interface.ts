import { ConcurrencyStrategy } from '@lab/shared';

// 단건 쿠폰 발급 시도 결과를 담는 표준 반환 타입
export interface CouponIssueResult {
  // ISSUED: 발급 성공 / SOLD_OUT: 재고 소진 / ERROR: 데드락·타임아웃 등 예외 발생
  status: 'ISSUED' | 'SOLD_OUT' | 'ERROR';
  // 낙관적 락(OPTIMISTIC) 충돌로 인해 재시도한 횟수 (나머지 전략은 0)
  retries: number;
  // 이 1건의 요청을 처리하는 데 걸린 시간 (ms)
  latencyMs: number;
}

// 5가지 동시성 전략이 반드시 구현해야 하는 공통 계약 (Strategy Pattern)
export interface CouponStrategy {
  // 자신이 어떤 전략인지 식별하는 Enum 값
  readonly type: ConcurrencyStrategy;

  // 시뮬레이션 시작 직전 1회 실행 (예: Redis 재고 키 초기화 등 사전 준비)
  prepare(eventId: string, stockCount: number): Promise<void>;

  // 유저 1명이 쿠폰 발급을 요청할 때 실행되는 핵심 메서드
  issue(
    eventId: string,
    userId: string,
    simulationId: string,
  ): Promise<CouponIssueResult>;
}
