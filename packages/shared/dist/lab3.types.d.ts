export type WebhookStatus = 'PENDING' | 'PROCESSING' | 'RETRYING' | 'COMPLETED' | 'DLQ';
export interface WebhookEventItem {
    id: string;
    idempotencyKey: string;
    paymentId: string;
    amount: number;
    status: WebhookStatus;
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    nextRetryAt: string | null;
    processedAt: string | null;
    createdAt: string;
}
export interface Lab3StateResponse {
    failureRate: number;
    duplicateBlockedCount: number;
    events: WebhookEventItem[];
}
export interface Lab3DuplicateBlockedEvent {
    idempotencyKey: string;
    totalBlockedCount: number;
    timestamp: string;
}
