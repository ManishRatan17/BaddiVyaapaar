import { submitOnce, reconcileSubmissions } from '../../db/submission.ts';
import { readLoanDetails } from '../../db/repositories.ts';
import { readHistory, filterHistory } from '../../db/history.ts';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';

import {
  clearReadCacheAtomically,
  ensureCacheOwner,
  getCacheMetadata,
  isCacheStale,
  replaceReadCacheAtomically,
} from '../../db/cache.ts';
import { runMigrations } from '../../db/migrate.ts';
import { createRepositories } from '../../db/repositories.ts';
import type { SqlExecutor, SqlValue } from '../../db/types.ts';
import { ApiError, createLedgerApiClient, type CloudSnapshot } from '../ledgerApiClient.ts';

function createInMemoryExecutor(): { executor: SqlExecutor; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  const normalize = (params?: readonly SqlValue[]) =>
    (params ?? []).map((v) => (typeof v === 'bigint' ? v.toString() : v));

  const executor: SqlExecutor = {
    async exec(sql) {
      raw.exec(sql);
    },
    async run(sql, params) {
      raw.prepare(sql).run(...normalize(params));
    },
    async all<T>(sql: string, params?: readonly SqlValue[]) {
      return raw.prepare(sql).all(...normalize(params)) as T[];
    },
    async get<T>(sql: string, params?: readonly SqlValue[]) {
      const row = raw.prepare(sql).get(...normalize(params));
      return (row ?? null) as T | null;
    },
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>) {
      raw.exec('BEGIN IMMEDIATE;');
      try {
        const result = await fn(executor);
        raw.exec('COMMIT;');
        return result;
      } catch (err) {
        raw.exec('ROLLBACK;');
        throw err;
      }
    },
  };
  return { executor, raw };
}

describe('B09: Online ledger API client', () => {
  it('sends Idempotency-Key and Bearer token on financial writes', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const client = createLedgerApiClient({
      baseUrl: 'https://api.example.com/',
      getAuthToken: () => 'dev-token-123',
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response(JSON.stringify({ id: 'loan-1', version: '1', transactionId: 'tx-1' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });

    const res = await client.createLoan(
      {
        personId: 'p-1',
        direction: 'LENT',
        paymentMethod: 'CHEQUE',
        effectiveDate: '2026-04-01',
        amountPaise: '1000000',
        monthlyRatePpm: '100000',
      },
      'idem-loan-abc',
    );

    assert.equal(res.id, 'loan-1');
    const payload = JSON.parse(String(calls[0].init.body));
    assert.equal(payload.paymentMethod, 'CHEQUE');
    assert.equal('accountId' in payload, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.example.com/api/v1/loans');
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(headers['Idempotency-Key'], 'idem-loan-abc');
    assert.equal(headers.Authorization, 'Bearer dev-token-123');
  });

  it('maps server errors truthfully and identifies network failures', async () => {
    const conflictClient = createLedgerApiClient({
      baseUrl: 'https://api.example.com',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: { code: 'VERSION_CONFLICT', requestId: 'req-9' } }), {
          status: 409,
        })) as typeof fetch,
    });

    await assert.rejects(
      () =>
        conflictClient.recordRepayment(
          'loan-1',
          {
            paymentId: 'pay-1',
            expectedVersion: 1,
            paymentMethod: 'UPI',
            effectiveDate: '2026-04-02',
            amountPaise: '50000',
          },
          'idem-pay-1',
        ),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.code, 'VERSION_CONFLICT');
        assert.equal(err.status, 409);
        assert.equal(err.requestId, 'req-9');
        assert.match(err.message, /another device/i);
        return true;
      },
    );

    const offlineClient = createLedgerApiClient({
      baseUrl: 'https://api.example.com',
      fetchImpl: (async () => {
        throw new TypeError('Network request failed');
      }) as typeof fetch,
    });

    assert.equal(await offlineClient.checkHealth(), false);
    await assert.rejects(
      () => offlineClient.fetchSnapshot(),
      (err: unknown) => err instanceof ApiError && err.isNetworkError === true,
    );
  });

  it('fetches authoritative /api/v1/reports totals inside fetchSnapshot()', async () => {
    const requested: string[] = [];
    const client = createLedgerApiClient({
      baseUrl: 'https://api.example.com',
      fetchImpl: (async (url: string | URL | Request) => {
        const path = new URL(String(url)).pathname;
        requested.push(path);
        if (path === '/api/v1/freshness') return Response.json({ snapshot: 'fixture-1' });
        assert.equal(new URL(String(url)).searchParams.get('snapshot'), 'fixture-1');
        if (path === '/api/v1/reports') {
          return new Response(
            JSON.stringify({
              items: [],
              total: 1,
              asOf: '2026-12-30',
              limit: 100,
              offset: 0,
              totals: {
                LENT: {
                  principalPaise: '1000000',
                  interestPaise: '300000',
                  totalDuePaise: '1300000',
                },
                BORROWED: {
                  principalPaise: '0',
                  interestPaise: '0',
                  totalDuePaise: '0',
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ items: [], total: 0, limit: 100, offset: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });

    const snapshot = await client.fetchSnapshot();
    assert.ok(requested.includes('/api/v1/reports'));
    assert.equal(snapshot.reports?.asOf, '2026-12-30');
    assert.equal(snapshot.reports?.totals.LENT.totalDuePaise, '1300000');
    assert.equal(BigInt(snapshot.reports!.totals.LENT.principalPaise), 1000000n);
    assert.equal(BigInt(snapshot.reports!.totals.LENT.interestPaise), 300000n);
  });
});

describe('B10 & B12: Read-only SQLite cache & retired offline outbox', () => {
  it('replaces cache atomically while preserving legacy outbox rows', async () => {
    const { executor } = createInMemoryExecutor();
    await runMigrations(executor);
    const repos = createRepositories(executor);

    // Seed a legacy pending outbox row simulating a pre-cloud-first queued write.
    await executor.run(
      `INSERT INTO sync_outbox (id, entity_type, entity_id, payload_json, status, attempts, created_at_utc)
       VALUES (?, ?, ?, ?, 'PENDING', 0, ?);`,
      [
        'legacy-outbox-1',
        'transaction',
        'legacy-tx-1',
        JSON.stringify({ id: 'legacy-tx-1' }),
        '2026-01-01T00:00:00.000Z',
      ],
    );

    const snapshot: CloudSnapshot = {
      syncedAtUtc: '2026-12-30T07:00:00.000Z',
      people: [
        {
          id: 'p-srv-1',
          name: 'Asha Mehta',
          phone: '9876543210',
          address: null,
          notes: null,
          version: '2',
          archived: false,
        },
      ],
      accounts: [
        {
          id: 'acc-upi',
          name: 'UPI',
          accountType: 'UPI',
          openingBalancePaise: '0',
          currentBalancePaise: '1000000',
          version: '1',
          archived: false,
        },
      ],
      loans: [
        {
          id: 'l-srv-1',
          personId: 'p-srv-1',
          direction: 'LENT',
          status: 'ACTIVE',
          agreedPrincipalPaise: '1000000',
          interestMethod: 'REDUCING_SIMPLE',
          dayCountConvention: 'ACTUAL_ACTUAL',
          calendarMonthProration: true,
          includeStartDate: true,
          notes: null,
          version: '2',
          startDate: '2026-04-01',
          maturityDate: null,
          rates: [{ date: '2026-04-01', ppm: '100000', period: 'MONTHLY' }],
        },
      ],
      transactions: [
        {
          id: 'tx-srv-rev',
          eventType: 'REVERSAL',
          effectiveDate: '2026-04-05',
          recordedAtUtc: '2026-04-05T10:00:00.000Z',
          totalAmountPaise: '0',
          paymentMethod: null,
          referenceNo: null,
          note: 'Historical reversal',
          reversesEventId: 'tx-srv-pay',
          reversed: false,
          allocations: [],
        },
        {
          id: 'tx-srv-pay',
          eventType: 'REPAYMENT',
          effectiveDate: '2026-04-04',
          recordedAtUtc: '2026-04-04T10:00:00.000Z',
          totalAmountPaise: '100000',
          paymentMethod: 'UPI',
          referenceNo: 'UTR1',
          note: null,
          reversesEventId: null,
          reversed: true,
          allocations: [
            {
              loanId: 'l-srv-1',
              accountId: 'acc-upi',
              component: 'INTEREST',
              amountPaise: '100000',
            },
          ],
        },
      ],
    };

    await replaceReadCacheAtomically(executor, snapshot);
    const { byLoan } = await readLoanDetails(executor);
    assert.equal(byLoan.get('l-srv-1')?.length, 2);
    const history = await readHistory(executor);
    assert.equal(history.length, 2);
    assert.equal(filterHistory(history, 'UPI', 'REVERSED', 'asha').length, 2);
    assert.equal(filterHistory(history, 'BANK', 'ALL', '').length, 0);
    assert.equal(history.find((row) => row.type === 'REVERSAL')?.interestPaise, 0n);
    assert.equal(history.find((row) => row.type === 'REPAYMENT')?.interestPaise, 100000n);

    const meta = await getCacheMetadata(executor);
    assert.equal(meta.lastSyncedAtUtc, snapshot.syncedAtUtc);
    assert.equal(meta.legacyPendingCount, 1);
    assert.equal(isCacheStale(meta.lastSyncedAtUtc, Date.parse('2026-12-30T07:01:00.000Z')), false);
    assert.equal(isCacheStale(meta.lastSyncedAtUtc, Date.parse('2026-12-30T07:10:00.000Z')), true);

    const cachedPeople = await repos.people.list();
    assert.equal((await repos.loans.getTerms('l-srv-1'))?.calendarMonthProration, true);
    assert.equal(cachedPeople.length, 1);
    assert.equal(cachedPeople[0].name, 'Asha Mehta');
    const cachedEvents = await repos.ledger.listEventsForLoan('l-srv-1');
    assert.equal(cachedEvents.length, 2);

    assert.equal('create' in repos.people, false);
    assert.equal(await repos.outbox.countLegacyPending(), 1);
    const preserved = await repos.outbox.listPending();
    assert.equal(preserved.length, 1);
    assert.equal(preserved[0].id, 'legacy-outbox-1');

    // B16: Switching owners clears cached financial records atomically while preserving legacy outbox.
    const firstBind = await ensureCacheOwner(executor, 'user-a');
    assert.equal(firstBind.clearedPrevious, false);
    assert.equal((await repos.people.list()).length, 1);

    const sameBind = await ensureCacheOwner(executor, 'user-a');
    assert.equal(sameBind.clearedPrevious, false);

    const switchBind = await ensureCacheOwner(executor, 'user-b');
    assert.equal(switchBind.clearedPrevious, true);
    assert.equal((await repos.people.list()).length, 0);
    assert.equal(await repos.outbox.countLegacyPending(), 1);

    await clearReadCacheAtomically(executor);
    assert.equal((await getCacheMetadata(executor)).lastSyncedAtUtc, null);
    assert.equal(await repos.outbox.countLegacyPending(), 1);
  });

  it('fetches account reconciliation from /api/v1/reports/accounts', async () => {
    const client = createLedgerApiClient({
      baseUrl: 'https://api.example.com',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            accounts: [
              {
                accountId: 'acc-upi',
                name: 'UPI',
                accountType: 'UPI',
                openingPaise: '0',
                receivedPaise: '150000',
                paidPaise: '50000',
                interestReceivedPaise: '10000',
                interestPaidPaise: '0',
                currentBalancePaise: '100000',
                differencePaise: '0',
                entries: '2',
              },
            ],
            totals: {
              openingPaise: '0',
              receivedPaise: '150000',
              paidPaise: '50000',
              currentBalancePaise: '100000',
              interestReceivedPaise: '10000',
              interestPaidPaise: '0',
            },
            unassigned: null,
            invalidTransactions: '0',
            reconciled: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });

    const recon = await client.fetchAccountReconciliation();
    assert.equal(recon.reconciled, true);
    assert.equal(recon.accounts[0].currentBalancePaise, '100000');
  });
});

it('recovers a committed payment after a lost response without posting on reconnect', async () => {
  const { executor } = createInMemoryExecutor();
  await runMigrations(executor);
  let key = '';
  await assert.rejects(
    submitOnce(executor, 'payment', { amountPaise: '100' }, async (id) => {
      key = id;
      throw Error('timeout');
    }),
    /timeout/,
  );
  const client = createLedgerApiClient({
    baseUrl: 'https://api.example.com',
    fetchImpl: async (url, opts) => {
      assert.equal(opts?.method, 'GET');
      assert.equal(new Headers(opts?.headers).get('idempotency-key'), key);
      return new Response(JSON.stringify({ result: { id: 'accepted' } }));
    },
  });
  assert.deepEqual(await reconcileSubmissions(executor, client), ['payment']);
  assert.deepEqual(await reconcileSubmissions(executor, client), []);
});

it('keeps one idempotency key per unresolved request', async () => {
  const { executor } = createInMemoryExecutor();
  await runMigrations(executor);
  let key = '';
  await assert.rejects(
    submitOnce(executor, 'loan', { amount: '500' }, async (id) => {
      key = id;
      throw Error('timeout');
    }),
  );
  assert.equal(await submitOnce(executor, 'loan', { amount: '500' }, async (id) => id), key);
});

it('rolls back cache changes when server positions are incomplete', async () => {
  const { executor } = createInMemoryExecutor();
  await runMigrations(executor);
  const snapshot = {
    syncedAtUtc: '2026-01-01T00:00:00Z',
    people: [],
    accounts: [],
    transactions: [],
    loans: [],
    snapshot: 'v1',
  };
  const portfolio = { snapshot: 'v1', positions: {}, kpis: { asOfDate: '2026-01-01' } };
  await replaceReadCacheAtomically(executor, snapshot, undefined, portfolio);
  const invalid = { ...portfolio, snapshot: 'v2', positions: { unknown: {} } };
  await assert.rejects(
    replaceReadCacheAtomically(executor, { ...snapshot, snapshot: 'v2' }, undefined, invalid, true),
    /Incomplete portfolio/,
  );
  const row = await executor.get<{ data: string }>('SELECT data FROM portfolio_snapshot');
  assert.equal(JSON.parse(row!.data).snapshot, 'v1');
});
