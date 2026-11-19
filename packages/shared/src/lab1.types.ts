export enum ConcurrencyStrategy {
      NAIVE = 'NAIVE',
      OPTIMISTIC = 'OPTIMISTIC',
      PESSIMISTIC = 'PESSIMISTIC',
      REDIS_LUA = 'REDIS_LUA',
      BULLMQ_QUEUE = 'BULLMQ_QUEUE',
    }
    
    export interface SimulateCouponRequest {
      strategy: ConcurrencyStrategy;
      totalUsers: number;
      stockCount: number;
    }

    export interface Lab1ProgressEvent {
      simulationId: string;
      strategy: ConcurrencyStrategy;
      totalUsers: number;
      stockCount: number;
      completedRequests: number;
      issuedCount: number;
      soldOutCount: number;
      conflictRetries: number;
      errorCount: number;
      remainingStock: number;
      elapsedMs: number;
      queueWaiting?: number;
    }

    export interface Lab1BenchmarkResult
    extends Lab1ProgressEvent {
      finishedAt: string;
      tps: number;
      avgLatencyMs: number;
      p95LatencyMs: number;
      isIntegrityValid: boolean;
    }