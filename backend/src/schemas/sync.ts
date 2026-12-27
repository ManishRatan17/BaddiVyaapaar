import { z } from 'zod';

export const syncOperationSchema = z.object({
  outboxId: z.string().min(1),
  entityType: z.enum(['person', 'loan', 'rate_period', 'transaction']),
  entityId: z.string().min(1),
  createdAtUtc: z.string().min(1),
  payload: z.record(z.unknown()),
});

export const syncPushBodySchema = z.object({
  operations: z.array(syncOperationSchema).max(200),
});

export type SyncOperation = z.infer<typeof syncOperationSchema>;
export type SyncPushBody = z.infer<typeof syncPushBodySchema>;

export interface SyncPushResponse {
  acceptedIds: string[];
  duplicateIds: string[];
  failedIds: string[];
  serverTimeUtc: string;
}

export interface SyncPullResponse {
  operations: Array<{
    entityType: SyncOperation['entityType'];
    entityId: string;
    createdAtUtc: string;
    payload: Record<string, unknown>;
  }>;
  serverTimeUtc: string;
}
