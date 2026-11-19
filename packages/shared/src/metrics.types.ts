export interface ServerMetricsTick {
      timestamp: number;
      heapUsedMB: number;
      heapTotalMB: number;
      rssMB: number;
      eventLoopLagMs: number;
      activeHttpRequests: number;
      queues: {
        couponWaiting: number;
        couponActive: number;
        webhookWaiting: number;
        webhookDelayed: number;
        webhookFailed: number;
      };
    }
    
    export interface SystemLogEvent {
      id: string;
      timestamp: string;
      lab: 'LAB1' | 'LAB2' | 'LAB3' | 'SYS';
      level: 'INFO' | 'WARN' | 'ERROR' |
      'SUCCESS';
      message: string;
    }