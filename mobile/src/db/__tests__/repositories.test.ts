import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';

import { computeLoanPosition } from '../../domain/interestEngine.ts';
import { percentToRatePpm, rupeesToPaise } from '../../domain/money.ts';
import { runMigrations } from '../migrate.ts';
import { createRepositories } from '../repositories.ts';
import type { SqlExecutor, SqlValue } from '../types.ts';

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

describe('SQLite ledger schema & repositories', () => {
  it('applies migrations idempotently', async () => {
    const { executor } = createInMemoryExecutor();
    const first = await runMigrations(executor);
    const second = await runMigrations(executor);

    assert.deepEqual(first, [1, 2]);
    assert.deepEqual(second, []);
  });

  it('persists people, loans, split payments, and reconciles with interestEngine', async () => {
    const { executor } = createInMemoryExecutor();
    await runMigrations(executor);
    const repos = createRepositories(executor);

    await repos.people.create({ id: 'p-1', name: 'Ramesh Kumar', phone: '9876543210' });
    await repos.loans.create({
      id: 'l-1',
      personId: 'p-1',
      direction: 'LENT',
      agreedPrincipalPaise: rupeesToPaise('50000'),
      interestMethod: 'REDUCING_SIMPLE',
      dayCountConvention: 'THIRTY_DAY_MONTH',
      startDate: '2026-01-01',
      ratePeriodId: 'rp-1',
      initialRatePpm: percentToRatePpm('2'),
      initialRatePeriod: 'MONTHLY',
      initialDisbursement: {
        eventId: 'ev-disb-1',
        idempotencyKey: 'idem-disb-1',
        effectiveDate: '2026-01-01',
        paymentMethod: 'UPI',
        amountPaise: rupeesToPaise('50000'),
      },
    });

    // Receive ₹11,000 split as ₹1,000 interest and ₹10,000 principal
    const firstPost = await repos.ledger.postTransaction({
      id: 'ev-pay-1',
      idempotencyKey: 'idem-pay-1',
      type: 'REPAYMENT',
      effectiveDate: '2026-01-31',
      paymentMethod: 'UPI',
      referenceNo: 'UTR123456',
      allocations: [
        { id: 'a-int-1', loanId: 'l-1', component: 'INTEREST', amountPaise: rupeesToPaise('1000') },
        { id: 'a-prin-1', loanId: 'l-1', component: 'PRINCIPAL', amountPaise: rupeesToPaise('10000') },
      ],
    });
    assert.equal(firstPost.posted, true);

    // Duplicate retry with same idempotencyKey MUST NOT double-apply
    const duplicatePost = await repos.ledger.postTransaction({
      id: 'ev-pay-1-dup',
      idempotencyKey: 'idem-pay-1',
      type: 'REPAYMENT',
      effectiveDate: '2026-01-31',
      allocations: [
        { id: 'a-dup-1', loanId: 'l-1', component: 'PRINCIPAL', amountPaise: rupeesToPaise('10000') },
      ],
    });
    assert.equal(duplicatePost.posted, false);
    assert.equal(duplicatePost.eventId, 'ev-pay-1');

    const terms = await repos.loans.getTerms('l-1');
    assert.ok(terms);
    const events = await repos.ledger.listEventsForLoan('l-1');
    const pos = computeLoanPosition(terms, events, '2026-01-31');

    assert.equal(pos.principalOutstandingPaise, rupeesToPaise('40000'));
    assert.equal(pos.interestAccruedPaise, rupeesToPaise('1000'));
    assert.equal(pos.interestPaidPaise, rupeesToPaise('1000'));
    assert.equal(pos.interestUnpaidPaise, 0n);
  });

  it('supports immutable reversal and keeps exact audit trail', async () => {
    const { executor } = createInMemoryExecutor();
    await runMigrations(executor);
    const repos = createRepositories(executor);

    await repos.people.create({ id: 'p-1', name: 'Suresh' });
    await repos.loans.create({
      id: 'l-1',
      personId: 'p-1',
      direction: 'LENT',
      agreedPrincipalPaise: rupeesToPaise('50000'),
      interestMethod: 'REDUCING_SIMPLE',
      dayCountConvention: 'THIRTY_DAY_MONTH',
      startDate: '2026-01-01',
      ratePeriodId: 'rp-1',
      initialRatePpm: percentToRatePpm('2'),
      initialRatePeriod: 'MONTHLY',
      initialDisbursement: {
        eventId: 'ev-disb-1',
        idempotencyKey: 'idem-disb-1',
        effectiveDate: '2026-01-01',
        amountPaise: rupeesToPaise('50000'),
      },
    });

    await repos.ledger.postTransaction({
      id: 'ev-cheque-1',
      idempotencyKey: 'idem-cheque-1',
      type: 'REPAYMENT',
      effectiveDate: '2026-01-16',
      paymentMethod: 'CHEQUE',
      allocations: [
        { id: 'a-c1', loanId: 'l-1', component: 'PRINCIPAL', amountPaise: rupeesToPaise('25000') },
      ],
    });

    await repos.ledger.reverseTransaction({
      reversalId: 'ev-rev-1',
      idempotencyKey: 'idem-rev-1',
      reversesEventId: 'ev-cheque-1',
      effectiveDate: '2026-01-18',
      reason: 'Cheque bounced',
    });

    const terms = await repos.loans.getTerms('l-1');
    assert.ok(terms);
    const events = await repos.ledger.listEventsForLoan('l-1');
    const pos = computeLoanPosition(terms, events, '2026-01-31');

    assert.equal(pos.principalOutstandingPaise, rupeesToPaise('50000'));
    assert.equal(pos.interestAccruedPaise, rupeesToPaise('1000'));
    assert.equal(events.length, 3);
  });

  it('enforces foreign-key integrity', async () => {
    const { executor } = createInMemoryExecutor();
    await runMigrations(executor);
    const repos = createRepositories(executor);

    await assert.rejects(() =>
      repos.loans.create({
        id: 'l-orphan',
        personId: 'missing-person',
        direction: 'LENT',
        agreedPrincipalPaise: rupeesToPaise('1000'),
        interestMethod: 'FLAT_SIMPLE',
        dayCountConvention: 'THIRTY_DAY_MONTH',
        startDate: '2026-01-01',
        ratePeriodId: 'rp-orphan',
        initialRatePpm: percentToRatePpm('1'),
        initialRatePeriod: 'MONTHLY',
      })
    );
  });

  it('rejects mismatched transaction totals, duplicate reversals, and duplicate rate periods', async () => {
    const { executor } = createInMemoryExecutor();
    await runMigrations(executor);
    const repos = createRepositories(executor);

    await repos.people.create({ id: 'p-1', name: 'Anita' });
    await repos.accounts.create({
      id: 'acc-upi',
      name: 'Main UPI',
      type: 'UPI',
      openingBalancePaise: rupeesToPaise('100000'),
    });
    await repos.loans.create({
      id: 'l-1',
      personId: 'p-1',
      direction: 'LENT',
      agreedPrincipalPaise: rupeesToPaise('20000'),
      interestMethod: 'REDUCING_SIMPLE',
      dayCountConvention: 'THIRTY_DAY_MONTH',
      startDate: '2026-01-01',
      ratePeriodId: 'rp-1',
      initialRatePpm: percentToRatePpm('2'),
      initialRatePeriod: 'MONTHLY',
      initialDisbursement: {
        eventId: 'ev-d1',
        idempotencyKey: 'idem-d1',
        effectiveDate: '2026-01-01',
        paymentMethod: 'UPI',
        amountPaise: rupeesToPaise('20000'),
      },
    });

    // 1. Mismatched totalAmountPaise MUST fail
    await assert.rejects(() =>
      repos.ledger.postTransaction({
        id: 'ev-bad-total',
        idempotencyKey: 'idem-bad-total',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-15',
        totalAmountPaise: rupeesToPaise('5000'),
        allocations: [
          {
            id: 'a-bad-1',
            loanId: 'l-1',
            accountId: 'acc-upi',
            component: 'PRINCIPAL',
            amountPaise: rupeesToPaise('4000'),
          },
        ],
      })
    );

    // 2. Duplicate reversal of same event MUST fail
    await repos.ledger.postTransaction({
      id: 'ev-p1',
      idempotencyKey: 'idem-p1',
      type: 'REPAYMENT',
      effectiveDate: '2026-01-20',
      allocations: [
        { id: 'a-p1', loanId: 'l-1', accountId: 'acc-upi', component: 'PRINCIPAL', amountPaise: rupeesToPaise('2000') },
      ],
    });
    await repos.ledger.reverseTransaction({
      reversalId: 'ev-r1',
      idempotencyKey: 'idem-r1',
      reversesEventId: 'ev-p1',
      effectiveDate: '2026-01-21',
      reason: 'First reversal',
    });
    await assert.rejects(() =>
      repos.ledger.reverseTransaction({
        reversalId: 'ev-r2',
        idempotencyKey: 'idem-r2',
        reversesEventId: 'ev-p1',
        effectiveDate: '2026-01-22',
        reason: 'Duplicate reversal',
      })
    );

    // 3. Duplicate rate period for same loan + effective_from MUST fail
    await assert.rejects(() =>
      repos.loans.addRatePeriod({
        id: 'rp-dup',
        loanId: 'l-1',
        effectiveFrom: '2026-01-01',
        ratePpm: percentToRatePpm('3'),
        ratePeriod: 'MONTHLY',
      })
    );

    // 4. Reversal after 2-minute window MUST be rejected
    await repos.ledger.postTransaction({
      id: 'ev-old-pay',
      idempotencyKey: 'idem-old-pay',
      type: 'REPAYMENT',
      effectiveDate: '2026-01-25',
      allocations: [
        { id: 'a-old', loanId: 'l-1', accountId: 'acc-upi', component: 'PRINCIPAL', amountPaise: rupeesToPaise('1000') },
      ],
    });
    await assert.rejects(
      () =>
        repos.ledger.reverseTransaction({
          reversalId: 'ev-late-rev',
          idempotencyKey: 'idem-late-rev',
          reversesEventId: 'ev-old-pay',
          effectiveDate: '2026-01-25',
          reason: 'Too late',
          nowMs: Date.now() + 2 * 60 * 1000 + 1000,
        }),
      /2 minutes/
    );

    // 5. Soft delete hides person from default list, preserves row, bumps version
    await repos.people.softDelete('p-1');
    const activePeople = await repos.people.list();
    assert.equal(activePeople.length, 0);
    const archivedPerson = await repos.people.getById('p-1');
    assert.ok(archivedPerson);
    assert.equal(archivedPerson.archived, true);
    assert.ok(archivedPerson.deletedAtUtc);
    assert.equal(archivedPerson.version, 2);
  });
});
