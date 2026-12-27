import type {
  SyncOperation,
  SyncPullResponse,
  SyncPushResponse,
} from '../schemas/sync.ts';

export interface SyncStore {
  /**
   * Persist one operation for an owner.
   * Returns `'accepted'` when newly written, or `'duplicate'` when already applied
   * (matched by outboxId or transaction idempotencyKey).
   */
  applyOperation(ownerId: string, op: SyncOperation): Promise<'accepted' | 'duplicate'>;
  /** List all owner operations recorded strictly after `sinceUtc`. */
  listSince(ownerId: string, sinceUtc: string | null): Promise<SyncPullResponse['operations']>;
}

/**
 * Reference in-memory store used for unit tests and local dry-runs.
 * Production deployments plug in PostgreSQL using `src/db/schema.sql`.
 */
export class InMemorySyncStore implements SyncStore {
  private readonly records: Array<{
    ownerId: string;
    outboxId: string;
    idempotencyKey?: string;
    entityType: SyncOperation['entityType'];
    entityId: string;
    createdAtUtc: string;
    payload: Record<string, unknown>;
  }> = [];

  async applyOperation(ownerId: string, op: SyncOperation): Promise<'accepted' | 'duplicate'> {
    const idempotencyKey =
      op.entityType === 'transaction' && typeof op.payload.idempotencyKey === 'string'
        ? op.payload.idempotencyKey
        : undefined;

    const alreadyExists = this.records.some(
      (r) =>
        r.ownerId === ownerId &&
        (r.outboxId === op.outboxId ||
          (idempotencyKey !== undefined && r.idempotencyKey === idempotencyKey))
    );

    if (alreadyExists) return 'duplicate';

    this.records.push({
      ownerId,
      outboxId: op.outboxId,
      idempotencyKey,
      entityType: op.entityType,
      entityId: op.entityId,
      createdAtUtc: op.createdAtUtc,
      payload: op.payload,
    });
    return 'accepted';
  }

  async listSince(
    ownerId: string,
    sinceUtc: string | null
  ): Promise<SyncPullResponse['operations']> {
    return this.records
      .filter((r) => r.ownerId === ownerId && (!sinceUtc || r.createdAtUtc > sinceUtc))
      .sort((a, b) => a.createdAtUtc.localeCompare(b.createdAtUtc))
      .map((r) => ({
        entityType: r.entityType,
        entityId: r.entityId,
        createdAtUtc: r.createdAtUtc,
        payload: r.payload,
      }));
  }
}

export class SyncService {
  private readonly store: SyncStore;

  constructor(store: SyncStore) {
    this.store = store;
  }

  async push(ownerId: string, operations: readonly SyncOperation[]): Promise<SyncPushResponse> {
    const acceptedIds: string[] = [];
    const duplicateIds: string[] = [];
    const failedIds: string[] = [];

    for (const op of operations) {
      try {
        const outcome = await this.store.applyOperation(ownerId, op);
        if (outcome === 'accepted') acceptedIds.push(op.outboxId);
        else duplicateIds.push(op.outboxId);
      } catch {
        failedIds.push(op.outboxId);
      }
    }

    return {
      acceptedIds,
      duplicateIds,
      failedIds,
      serverTimeUtc: new Date().toISOString(),
    };
  }

  async pull(ownerId: string, sinceUtc: string | null): Promise<SyncPullResponse> {
    const operations = await this.store.listSince(ownerId, sinceUtc);
    return {
      operations,
      serverTimeUtc: new Date().toISOString(),
    };
  }
}
