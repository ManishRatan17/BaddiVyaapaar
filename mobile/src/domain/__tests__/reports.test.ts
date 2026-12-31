import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeLoanPosition } from './interestEngine.ts';
import { percentToRatePpm, rupeesToPaise } from '../money.ts';
import {
  buildLedgerReport,
  buildPeriodAnalytics,
  buildTransactionLog,

  getIsoWeekKey,
} from './legacyReports.ts';
import {formatShareableSummary,generateLedgerCsv} from '../reports.ts';
import type { LedgerEvent, LoanTerms } from '../types.ts';

function makeSampleLoans() {
  const lentTerms: LoanTerms = {
    id: 'l-1',
    direction: 'LENT',
    currency: 'INR',
    agreedPrincipalPaise: rupeesToPaise('50000'),
    interestMethod: 'REDUCING_SIMPLE',
    dayCountConvention: 'THIRTY_DAY_MONTH',
    includeStartDate: true,
    ratePeriods: [
      { effectiveFrom: '2026-01-01', ratePpm: percentToRatePpm('2'), ratePeriod: 'MONTHLY' },
    ],
  };
  const lentEvents: LedgerEvent[] = [
    {
      id: 'e1',
      type: 'DISBURSEMENT',
      effectiveDate: '2026-01-01',
      paymentMethod: 'UPI',
      allocations: [{ loanId: 'l-1', component: 'PRINCIPAL', amountPaise: rupeesToPaise('50000') }],
    },
    {
      id: 'e2',
      type: 'REPAYMENT',
      effectiveDate: '2026-01-31',
      paymentMethod: 'UPI',
      allocations: [
        { loanId: 'l-1', component: 'INTEREST', amountPaise: rupeesToPaise('1000') },
        { loanId: 'l-1', component: 'PRINCIPAL', amountPaise: rupeesToPaise('10000') },
      ],
    },
  ];

  const borrowedTerms: LoanTerms = {
    id: 'b-1',
    direction: 'BORROWED',
    currency: 'INR',
    agreedPrincipalPaise: rupeesToPaise('20000'),
    interestMethod: 'REDUCING_SIMPLE',
    dayCountConvention: 'THIRTY_DAY_MONTH',
    includeStartDate: true,
    ratePeriods: [
      { effectiveFrom: '2026-04-01', ratePpm: percentToRatePpm('1.5'), ratePeriod: 'MONTHLY' },
    ],
  };
  const borrowedEvents: LedgerEvent[] = [
    {
      id: 'b1',
      type: 'DISBURSEMENT',
      effectiveDate: '2026-04-01',
      paymentMethod: 'CASH',
      allocations: [{ loanId: 'b-1', component: 'PRINCIPAL', amountPaise: rupeesToPaise('20000') }],
    },
    {
      id: 'b2',
      type: 'REPAYMENT',
      effectiveDate: '2026-05-01',
      paymentMethod: 'CASH',
      note: 'Paid, cash receipt',
      allocations: [{ loanId: 'b-1', component: 'INTEREST', amountPaise: rupeesToPaise('300') }],
    },
  ];

  return [
    {
      loanId: 'l-1',
      personName: 'Ramesh Kumar',
      direction: 'LENT' as const,
      startDate: '2026-01-01',
      position: computeLoanPosition(lentTerms, lentEvents, '2026-05-01'),
      events: lentEvents,
    },
    {
      loanId: 'b-1',
      personName: 'Suresh, Verma',
      direction: 'BORROWED' as const,
      startDate: '2026-04-01',
      position: computeLoanPosition(borrowedTerms, borrowedEvents, '2026-05-01'),
      events: borrowedEvents,
    },
  ];
}

describe('reports & CSV export engine', () => {
  it('reconciles cash-basis KPIs across all time and filters by Indian FY', () => {
    const loans = makeSampleLoans();

    const allTime = buildLedgerReport(loans, 'ALL');
    assert.deepEqual(allTime.availableFys, ['FY 2026-27', 'FY 2025-26']);
    assert.equal(allTime.principalDisbursedPaise, rupeesToPaise('50000'));
    assert.equal(allTime.principalRecoveredPaise, rupeesToPaise('10000'));
    assert.equal(allTime.principalBorrowedPaise, rupeesToPaise('20000'));
    assert.equal(allTime.interestCollectedPaise, rupeesToPaise('1000'));
    assert.equal(allTime.interestPaidPaise, rupeesToPaise('300'));
    assert.equal(allTime.netInterestCashFlowPaise, rupeesToPaise('700'));
    assert.equal(allTime.monthly.length, 2);

    const fy2526 = buildLedgerReport(loans, 'FY 2025-26');
    assert.equal(fy2526.interestCollectedPaise, rupeesToPaise('1000'));
    assert.equal(fy2526.interestPaidPaise, 0n);
    assert.equal(fy2526.netInterestCashFlowPaise, rupeesToPaise('1000'));
  });

  it('escapes commas in CSV exports and formats readable WhatsApp summary', () => {
    const loans = makeSampleLoans();
    const csv = generateLedgerCsv(loans, 'FY 2026-27');
    assert.ok(csv.includes('"Suresh, Verma"'));
    assert.ok(csv.includes('"Paid, cash receipt"'));
    assert.ok(csv.includes('300.00'));
    assert.ok(!csv.includes('Ramesh Kumar'));

    const summary = formatShareableSummary(buildLedgerReport(loans, 'ALL'), '2026-05-01');
    assert.ok(summary.includes('Net Interest Cash Flow: ₹700'));
    assert.ok(summary.includes('Accrual Basis'));
  });

  it('computes weekly, monthly, and yearly analytics and builds searchable transaction log', () => {
    const loans = makeSampleLoans();

    const weekly = buildPeriodAnalytics(loans, 'WEEK', 'ALL');
    assert.equal(weekly.length >= 2, true);
    assert.equal(getIsoWeekKey('2026-01-01'), '2026-W01');

    const monthly = buildPeriodAnalytics(loans, 'MONTH', 'ALL');
    assert.equal(monthly.length, 3);
    assert.equal(monthly[0].moneyLentPaise, rupeesToPaise('50000'));
    assert.equal(monthly[0].interestEarnedPaise, rupeesToPaise('1000'));

    const yearly = buildPeriodAnalytics(loans, 'YEAR', 'ALL');
    assert.equal(yearly.length, 1);
    assert.equal(yearly[0].key, '2026');
    assert.equal(yearly[0].moneyBorrowedPaise, rupeesToPaise('20000'));
    assert.equal(yearly[0].interestPaidPaise, rupeesToPaise('300'));

    const searchUpi = buildTransactionLog(loans, { search: 'upi', filter: 'ALL' });
    assert.equal(searchUpi.length, 2);
    assert.equal(searchUpi[0].principalPaise, rupeesToPaise('10000'));
    assert.equal(searchUpi[0].interestPaise, rupeesToPaise('1000'));
    assert.equal(searchUpi[0].totalAmountPaise, rupeesToPaise('11000'));

    const borrowedOnly = buildTransactionLog(loans, { filter: 'BORROWED' });
    assert.equal(borrowedOnly.length, 2);
    assert.equal(borrowedOnly[0].personName, 'Suresh, Verma');
  });
});
