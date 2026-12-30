import { z } from 'zod/v3';

export const syncOperationSchema = z.object({
  outboxId: z.string().min(1),
  entityType: z.enum(['person', 'account', 'loan', 'rate_period', 'transaction']),
  entityId: z.string().min(1),
  createdAtUtc: z.string().min(1),
  /** Optional optimistic concurrency version for mutable records (person, account, loan). */
  expectedVersion: z.number().int().min(1).optional(),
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
  conflictIds: string[];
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
