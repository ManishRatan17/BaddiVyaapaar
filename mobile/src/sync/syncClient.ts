import type { SyncOutboxRecord } from '../db/repositories';

export interface SyncPushResult {
  attempted: number;
  accepted: number;
  duplicates: number;
  conflicts: number;
  failed: number;
}

export interface OutboxSyncAdapter {
  listPending(limit?: number): Promise<SyncOutboxRecord[]>;
  markSent(ids: readonly string[]): Promise<void>;
  markFailed(ids: readonly string[]): Promise<void>;
}

/**
 * Push pending local `sync_outbox` items to the backend `/sync/push` endpoint.
 * Offline-safe: if the network fails, items remain PENDING/FAILED for the next retry,
 * and server-side idempotency guarantees no duplicate transactions are ever created.
 */
export async function pushPendingOutbox(params: {
  baseUrl: string;
  authToken: string;
  outbox: OutboxSyncAdapter;
  fetchImpl?: typeof fetch;
  batchSize?: number;
}): Promise<SyncPushResult> {
  const fetchFn = params.fetchImpl ?? fetch;
  const pending = await params.outbox.listPending(params.batchSize ?? 50);

  if (pending.length === 0) {
    return { attempted: 0, accepted: 0, duplicates: 0, conflicts: 0, failed: 0 };
  }

  const operations = pending.map((item) => ({
    outboxId: item.id,
    entityType: item.entityType,
    entityId: item.entityId,
    createdAtUtc: item.createdAtUtc,
    payload: JSON.parse(item.payloadJson),
  }));

  try {
    const response = await fetchFn(`${params.baseUrl.replace(/\/$/, '')}/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.authToken}`,
      },
      body: JSON.stringify({ operations }),
    });

    if (!response.ok) {
      await params.outbox.markFailed(pending.map((p) => p.id));
      return {
        attempted: pending.length,
        accepted: 0,
        duplicates: 0,
        conflicts: 0,
        failed: pending.length,
      };
    }

    const body = (await response.json()) as {
      acceptedIds: string[];
      duplicateIds: string[];
      conflictIds?: string[];
      failedIds: string[];
    };

    const conflictIds = body.conflictIds ?? [];
    const settledIds = [...body.acceptedIds, ...body.duplicateIds];
    if (settledIds.length > 0) await params.outbox.markSent(settledIds);
    const retryOrReviewIds = [...body.failedIds, ...conflictIds];
    if (retryOrReviewIds.length > 0) await params.outbox.markFailed(retryOrReviewIds);

    return {
      attempted: pending.length,
      accepted: body.acceptedIds.length,
      duplicates: body.duplicateIds.length,
      conflicts: conflictIds.length,
      failed: body.failedIds.length,
    };
  } catch {
    await params.outbox.markFailed(pending.map((p) => p.id));
    return {
      attempted: pending.length,
      accepted: 0,
      duplicates: 0,
      conflicts: 0,
      failed: pending.length,
    };
  }
}
