import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { InMemorySyncStore, SyncService } from '../services/syncService.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const schemaSql = readFileSync(join(__dirname, '../db/schema.sql'), 'utf8');
const migration002Sql = readFileSync(
  join(__dirname, '../db/migrations/002_hardened_ledger_schema.sql'),
  'utf8'
);

describe('backend sync service (offline-first backup)', () => {
  it('accepts first push and treats duplicate retries as idempotent duplicates', async () => {
    const service = new SyncService(new InMemorySyncStore());
    const txOp = {
      outboxId: 'outbox-transaction-tx-1',
      entityType: 'transaction' as const,
      entityId: 'tx-1',
      createdAtUtc: '2026-12-27T12:00:00.000Z',
      payload: {
        id: 'tx-1',
        idempotencyKey: 'idem-tx-1',
        type: 'REPAYMENT',
        totalAmountPaise: '1100000',
        allocations: [
          { component: 'INTEREST', amountPaise: '100000' },
          { component: 'PRINCIPAL', amountPaise: '1000000' },
        ],
      },
    };

    const first = await service.push('owner-1', [txOp]);
    assert.deepEqual(first.acceptedIds, ['outbox-transaction-tx-1']);
    assert.deepEqual(first.duplicateIds, []);
    assert.deepEqual(first.conflictIds, []);

    const retry = await service.push('owner-1', [
      { ...txOp, outboxId: 'outbox-transaction-tx-1-retry' },
    ]);
    assert.deepEqual(retry.acceptedIds, []);
    assert.deepEqual(retry.duplicateIds, ['outbox-transaction-tx-1-retry']);
  });

  it('rejects mismatched allocation totals and duplicate reversals', async () => {
    const service = new SyncService(new InMemorySyncStore());

    const mismatch = await service.push('owner-1', [
      {
        outboxId: 'outbox-bad',
        entityType: 'transaction',
        entityId: 'tx-bad',
        createdAtUtc: '2026-12-28T01:00:00.000Z',
        payload: {
          id: 'tx-bad',
          idempotencyKey: 'idem-bad',
          type: 'REPAYMENT',
          totalAmountPaise: '500000',
          allocations: [{ component: 'PRINCIPAL', amountPaise: '400000' }],
        },
      },
    ]);
    assert.deepEqual(mismatch.failedIds, ['outbox-bad']);

    const rev1 = await service.push('owner-1', [
      {
        outboxId: 'outbox-rev-1',
        entityType: 'transaction',
        entityId: 'rev-1',
        createdAtUtc: '2026-12-28T01:05:00.000Z',
        payload: {
          id: 'rev-1',
          idempotencyKey: 'idem-rev-1',
          type: 'REVERSAL',
          reversesEventId: 'tx-1',
          allocations: [],
        },
      },
    ]);
    assert.deepEqual(rev1.acceptedIds, ['outbox-rev-1']);

    const revDup = await service.push('owner-1', [
      {
        outboxId: 'outbox-rev-2',
        entityType: 'transaction',
        entityId: 'rev-2',
        createdAtUtc: '2026-12-28T01:06:00.000Z',
        payload: {
          id: 'rev-2',
          idempotencyKey: 'idem-rev-2',
          type: 'REVERSAL',
          reversesEventId: 'tx-1',
          allocations: [],
        },
      },
    ]);
    assert.deepEqual(revDup.duplicateIds, ['outbox-rev-2']);
  });

  it('deduplicates rate periods by loanId + effectiveFrom and detects version conflicts', async () => {
    const service = new SyncService(new InMemorySyncStore());

    const rp1 = await service.push('owner-1', [
      {
        outboxId: 'outbox-rp-1',
        entityType: 'rate_period',
        entityId: 'rp-1',
        createdAtUtc: '2026-12-28T01:00:00.000Z',
        payload: { id: 'rp-1', loanId: 'l-1', effectiveFrom: '2026-01-01', ratePpm: '20000' },
      },
      {
        outboxId: 'outbox-rp-dup',
        entityType: 'rate_period',
        entityId: 'rp-2',
        createdAtUtc: '2026-12-28T01:01:00.000Z',
        payload: { id: 'rp-2', loanId: 'l-1', effectiveFrom: '2026-01-01', ratePpm: '30000' },
      },
    ]);
    assert.deepEqual(rp1.acceptedIds, ['outbox-rp-1']);
    assert.deepEqual(rp1.duplicateIds, ['outbox-rp-dup']);

    await service.push('owner-1', [
      {
        outboxId: 'outbox-person-v2',
        entityType: 'person',
        entityId: 'p1-v2',
        createdAtUtc: '2026-12-28T02:00:00.000Z',
        payload: { id: 'p1', name: 'Ramesh Updated', version: 2 },
      },
    ]);

    const stale = await service.push('owner-1', [
      {
        outboxId: 'outbox-person-stale',
        entityType: 'person',
        entityId: 'p1-stale',
        createdAtUtc: '2026-12-28T02:01:00.000Z',
        expectedVersion: 1,
        payload: { id: 'p1', name: 'Stale Write', version: 2 },
      },
    ]);
    assert.deepEqual(stale.conflictIds, ['outbox-person-stale']);
  });

  it('isolates data strictly per owner and supports incremental pull', async () => {
    const service = new SyncService(new InMemorySyncStore());

    await service.push('owner-A', [
      {
        outboxId: 'outbox-1',
        entityType: 'person',
        entityId: 'p1',
        createdAtUtc: '2026-12-27T10:00:00.000Z',
        payload: { id: 'p1', name: 'Ramesh' },
      },
      {
        outboxId: 'outbox-2',
        entityType: 'account',
        entityId: 'acc-1',
        createdAtUtc: '2026-12-27T12:00:00.000Z',
        payload: { id: 'acc-1', name: 'Cash', accountType: 'CASH', openingBalancePaise: '50000' },
      },
    ]);

    assert.equal((await service.pull('owner-B', null)).operations.length, 0);
    const incremental = await service.pull('owner-A', '2026-12-27T10:00:00.000Z');
    assert.equal(incremental.operations.length, 1);
    assert.equal(incremental.operations[0].entityType, 'account');
  });
});

describe('PostgreSQL schema & migration 002 invariants', () => {
  it('enforces ON DELETE RESTRICT, totals, reversals, accounts, views, RLS, and indexes', () => {
    assert.equal(/ON DELETE CASCADE/i.test(schemaSql), false);
    for (const sql of [schemaSql, migration002Sql]) {
      assert.match(sql, /ON DELETE RESTRICT/i);
      assert.match(sql, /total_amount_paise/);
      assert.match(sql, /fn_verify_transaction_total/);
      assert.match(sql, /idx_tx_unique_reversal/);
      assert.match(sql, /CREATE TABLE IF NOT EXISTS accounts/i);
      assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
      assert.match(sql, /v_monthly_cash_flow/);
      assert.match(sql, /v_account_balances/);
      assert.match(sql, /sync_checkpoints/);
    }
  });
});
