import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { InMemorySyncStore, SyncService } from '../services/syncService.ts';

describe('backend sync service (offline-first backup)', () => {
  it('accepts first push and treats duplicate retries as idempotent duplicates', async () => {
    const service = new SyncService(new InMemorySyncStore());
    const txOp = {
      outboxId: 'outbox-transaction-tx-1',
      entityType: 'transaction' as const,
      entityId: 'tx-1',
      createdAtUtc: '2026-12-27T12:00:00.000Z',
      payload: { id: 'tx-1', idempotencyKey: 'idem-tx-1', amountPaise: '1100000' },
    };

    const first = await service.push('owner-1', [txOp]);
    assert.deepEqual(first.acceptedIds, ['outbox-transaction-tx-1']);
    assert.deepEqual(first.duplicateIds, []);

    // Same idempotencyKey sent with a new outboxId MUST still be deduplicated
    const retry = await service.push('owner-1', [
      { ...txOp, outboxId: 'outbox-transaction-tx-1-retry' },
    ]);
    assert.deepEqual(retry.acceptedIds, []);
    assert.deepEqual(retry.duplicateIds, ['outbox-transaction-tx-1-retry']);
  });

  it('isolates data strictly per owner', async () => {
    const service = new SyncService(new InMemorySyncStore());

    await service.push('owner-A', [
      {
        outboxId: 'outbox-person-p1',
        entityType: 'person',
        entityId: 'p1',
        createdAtUtc: '2026-12-27T12:00:00.000Z',
        payload: { id: 'p1', name: 'Ramesh' },
      },
    ]);

    const ownerAPull = await service.pull('owner-A', null);
    const ownerBPull = await service.pull('owner-B', null);

    assert.equal(ownerAPull.operations.length, 1);
    assert.equal(ownerBPull.operations.length, 0);
  });

  it('supports incremental pull using sinceUtc cursor', async () => {
    const service = new SyncService(new InMemorySyncStore());

    await service.push('owner-1', [
      {
        outboxId: 'outbox-1',
        entityType: 'person',
        entityId: 'p1',
        createdAtUtc: '2026-12-27T10:00:00.000Z',
        payload: { id: 'p1', name: 'Ramesh' },
      },
      {
        outboxId: 'outbox-2',
        entityType: 'person',
        entityId: 'p2',
        createdAtUtc: '2026-12-27T12:00:00.000Z',
        payload: { id: 'p2', name: 'Suresh' },
      },
    ]);

    const incremental = await service.pull('owner-1', '2026-12-27T10:00:00.000Z');
    assert.equal(incremental.operations.length, 1);
    assert.equal(incremental.operations[0].entityId, 'p2');
  });
});
