import type { SyncOutboxRecord } from '../db/repositories.ts';

export interface SyncPushResult {
  attempted: number;
  accepted: number;
  duplicates: number;
  conflicts: number;
  failed: number;
  retired: true;
  legacyPendingCount: number;
}

export interface OutboxSyncAdapter {
  listPending(limit?: number): Promise<SyncOutboxRecord[]>;
  markSent(ids: readonly string[]): Promise<void>;
  markFailed(ids: readonly string[]): Promise<void>;
}

/**
 * Inspect legacy queued outbox items without modifying or deleting them.
 */
export async function inspectLegacyOutbox(
  outbox: Pick<OutboxSyncAdapter, 'listPending'>,
  limit = 100
): Promise<SyncOutboxRecord[]> {
  return outbox.listPending(limit);
}

/**
 * @deprecated RETIRED in Cloud-First R1.
 * All financial writes now go directly through the online `/api/v1/*` API client.
 * This stub never sends requests and never deletes or modifies legacy `sync_outbox` rows.
 */
export async function pushPendingOutbox(params: {
  baseUrl: string;
  authToken: string;
  outbox: OutboxSyncAdapter;
  fetchImpl?: typeof fetch;
  batchSize?: number;
}): Promise<SyncPushResult> {
  const pending = await params.outbox.listPending(params.batchSize ?? 50);
  return {
    attempted: 0,
    accepted: 0,
    duplicates: 0,
    conflicts: 0,
    failed: 0,
    retired: true,
    legacyPendingCount: pending.length,
  };
}
