import type {
  SyncOperation,
  SyncPullResponse,
  SyncPushResponse,
} from '../schemas/sync.ts';

export type ApplyOperationResult = 'accepted' | 'duplicate' | 'conflict';

export interface SyncStore {
  /**
   * Persist one operation for an owner.
   * - `'accepted'` when newly written
   * - `'duplicate'` when already applied (outboxId / idempotencyKey / rate_period loan+date / duplicate reversal)
   * - `'conflict'` when a mutable record's `expectedVersion` is behind the server version
   */
  applyOperation(ownerId: string, op: SyncOperation): Promise<ApplyOperationResult>;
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
    reversesEventId?: string;
    ratePeriodKey?: string;
    entityType: SyncOperation['entityType'];
    entityId: string;
    createdAtUtc: string;
    payload: Record<string, unknown>;
  }> = [];

  private readonly versions = new Map<string, number>();

  private entityVersionKey(ownerId: string, entityType: string, logicalId: string): string {
    return `${ownerId}:${entityType}:${logicalId}`;
  }

  async applyOperation(ownerId: string, op: SyncOperation): Promise<ApplyOperationResult> {
    const idempotencyKey =
      op.entityType === 'transaction' && typeof op.payload.idempotencyKey === 'string'
        ? op.payload.idempotencyKey
        : undefined;

    const reversesEventId =
      op.entityType === 'transaction' && typeof op.payload.reversesEventId === 'string'
        ? op.payload.reversesEventId
        : undefined;

    const ratePeriodKey =
      op.entityType === 'rate_period' &&
      typeof op.payload.loanId === 'string' &&
      typeof op.payload.effectiveFrom === 'string'
        ? `${op.payload.loanId}:${op.payload.effectiveFrom}`
        : undefined;

    // Validate allocation sum when transaction includes totalAmountPaise
    if (op.entityType === 'transaction') {
      const isReversal = op.payload.type === 'REVERSAL';
      const allocations = Array.isArray(op.payload.allocations)
        ? (op.payload.allocations as Array<{ amountPaise?: string | number }>)
        : [];

      if (isReversal && allocations.length > 0) {
        throw new Error('Reversal transaction cannot contain allocations.');
      }
      if (isReversal && !reversesEventId) {
        throw new Error('Reversal transaction must specify reversesEventId.');
      }

      if (!isReversal && typeof op.payload.totalAmountPaise === 'string') {
        const expectedTotal = BigInt(op.payload.totalAmountPaise);
        const allocSum = allocations.reduce(
          (sum, a) => sum + BigInt(a.amountPaise ?? 0),
          0n
        );
        if (expectedTotal !== allocSum) {
          throw new Error(
            `Allocation mismatch: expected ${expectedTotal}, got ${allocSum}.`
          );
        }
      }
    }

    const alreadyExists = this.records.some(
      (r) =>
        r.ownerId === ownerId &&
        (r.outboxId === op.outboxId ||
          (idempotencyKey !== undefined && r.idempotencyKey === idempotencyKey) ||
          (reversesEventId !== undefined && r.reversesEventId === reversesEventId) ||
          (ratePeriodKey !== undefined && r.ratePeriodKey === ratePeriodKey))
    );

    if (alreadyExists) return 'duplicate';

    // Version conflict detection for mutable entities
    const isMutable =
      op.entityType === 'person' || op.entityType === 'account' || op.entityType === 'loan';
    const logicalId = typeof op.payload.id === 'string' ? op.payload.id : op.entityId;
    const versionKey = this.entityVersionKey(ownerId, op.entityType, logicalId);

    if (isMutable && op.expectedVersion !== undefined) {
      const currentVersion = this.versions.get(versionKey) ?? 0;
      if (currentVersion > op.expectedVersion) {
        return 'conflict';
      }
    }

    this.records.push({
      ownerId,
      outboxId: op.outboxId,
      idempotencyKey,
      reversesEventId,
      ratePeriodKey,
      entityType: op.entityType,
      entityId: op.entityId,
      createdAtUtc: op.createdAtUtc,
      payload: op.payload,
    });

    if (isMutable) {
      const nextVersion =
        typeof op.payload.version === 'number'
          ? op.payload.version
          : (this.versions.get(versionKey) ?? 0) + 1;
      this.versions.set(versionKey, nextVersion);
    }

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
    const conflictIds: string[] = [];
    const failedIds: string[] = [];

    for (const op of operations) {
      try {
        const outcome = await this.store.applyOperation(ownerId, op);
        if (outcome === 'accepted') acceptedIds.push(op.outboxId);
        else if (outcome === 'duplicate') duplicateIds.push(op.outboxId);
        else conflictIds.push(op.outboxId);
      } catch {
        failedIds.push(op.outboxId);
      }
    }

    return {
      acceptedIds,
      duplicateIds,
      conflictIds,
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
