export interface Lab2StatusResponse {
      totalRecords: number;
      naiveSafeLimit: number;
      isSeeded: boolean;
    }

    export interface Lab2SeedResponse {
      count: number;
      durationMs: number;
    }

    export interface Lab2StreamProgressEvent
    {
      mode: 'NAIVE' | 'STREAM';
      processedRows: number;
      totalRows: number;
      heapUsedMB: number;
      elapsedMs: number;
      done: boolean;
    }