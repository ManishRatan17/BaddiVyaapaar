import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  assertNotFutureDate,
  daysInYear,
  getIndianFinancialYear,
  isLeapYear,
} from '../dates.ts';
import {
  allocatePaymentWaterfall,
  canReverseEvent,
  computeLoanPosition,
  getReversalRemainingMs,
  REVERSAL_WINDOW_MS,
  validateRepaymentAgainstPosition,
} from '../interestEngine.ts';
import {
  amountToWordsINR,
  formatINR,
  percentToRatePpm,
  rupeesToPaise,
} from '../money.ts';
import type { LedgerEvent, LoanTerms } from '../types.ts';

describe('money helpers (en-IN & exact BigInt)', () => {
  it('parses INR amounts into exact paise without floating-point errors', () => {
    assert.equal(rupeesToPaise('50,000'), 5_000_000n);
    assert.equal(rupeesToPaise('₹1,23,456.78'), 12_345_678n);
    assert.equal(rupeesToPaise('10.5'), 1_050n);
    assert.equal(rupeesToPaise('0.01'), 1n);
  });

  it('formats paise using Indian digit grouping', () => {
    assert.equal(formatINR(5_000_000n), '₹50,000');
    assert.equal(formatINR(12_345_678n), '₹1,23,456.78');
    assert.equal(formatINR(1_00_00_000_00n), '₹1,00,00,000');
    assert.equal(formatINR(-30_000n), '-₹300');
  });

  it('converts amounts to Indian English words for STT confirmation', () => {
    assert.equal(amountToWordsINR(1_500_000n), 'Fifteen Thousand Rupees');
    assert.equal(amountToWordsINR(5_000_000n), 'Fifty Thousand Rupees');
    assert.equal(amountToWordsINR(12_500_050n), 'One Lakh Twenty Five Thousand Rupees and Fifty Paise');
    assert.equal(amountToWordsINR(0n), 'Zero Rupees');
  });

  it('parses percentage rates into exact RatePpm', () => {
    assert.equal(percentToRatePpm('2'), 20_000n);
    assert.equal(percentToRatePpm('1.5%'), 15_000n);
    assert.equal(percentToRatePpm('18.25'), 182_500n);
  });
});

describe('date helpers', () => {
  it('handles leap years and Indian Financial Year (Apr-Mar)', () => {
    assert.equal(isLeapYear(2024), true);
    assert.equal(isLeapYear(2026), false);
    assert.equal(daysInYear(2024), 366);
    assert.equal(getIndianFinancialYear('2026-03-31'), 'FY 2025-26');
    assert.equal(getIndianFinancialYear('2026-04-01'), 'FY 2026-27');
  });

  it('blocks future dates for money movements while allowing today and past dates', () => {
    assert.doesNotThrow(() => assertNotFutureDate('2026-12-28', '2026-12-28', 'Disbursement date'));
    assert.doesNotThrow(() => assertNotFutureDate('2026-01-01', '2026-12-28', 'Disbursement date'));
    assert.throws(
      () => assertNotFutureDate('2026-12-29', '2026-12-28', 'Disbursement date'),
      /cannot be in the future/
    );
  });
});

describe('interest engine — Section 11 critical test cases', () => {
  it('Case 1: Lend ₹50,000 at 2% monthly, collect ₹1,000 interest — principal stays ₹50,000', () => {
    const terms: LoanTerms = {
      id: 'loan-1',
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

    const events: LedgerEvent[] = [
      {
        id: 'e1',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [{ loanId: 'loan-1', component: 'PRINCIPAL', amountPaise: rupeesToPaise('50000') }],
      },
      {
        id: 'e2',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-31',
        allocations: [{ loanId: 'loan-1', component: 'INTEREST', amountPaise: rupeesToPaise('1000') }],
      },
    ];

    const pos = computeLoanPosition(terms, events, '2026-01-31');
    assert.equal(pos.principalOutstandingPaise, rupeesToPaise('50000'));
    assert.equal(pos.interestAccruedPaise, rupeesToPaise('1000'));
    assert.equal(pos.interestPaidPaise, rupeesToPaise('1000'));
    assert.equal(pos.interestUnpaidPaise, 0n);
    assert.equal(pos.totalOutstandingPaise, rupeesToPaise('50000'));
  });

  it('Case 2: Borrow ₹20,000 at 1.5% monthly, pay ₹300 interest — principal owed stays ₹20,000', () => {
    const terms: LoanTerms = {
      id: 'loan-2',
      direction: 'BORROWED',
      currency: 'INR',
      agreedPrincipalPaise: rupeesToPaise('20000'),
      interestMethod: 'REDUCING_SIMPLE',
      dayCountConvention: 'THIRTY_DAY_MONTH',
      includeStartDate: true,
      ratePeriods: [
        { effectiveFrom: '2026-01-01', ratePpm: percentToRatePpm('1.5'), ratePeriod: 'MONTHLY' },
      ],
    };

    const events: LedgerEvent[] = [
      {
        id: 'e1',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [{ loanId: 'loan-2', component: 'PRINCIPAL', amountPaise: rupeesToPaise('20000') }],
      },
      {
        id: 'e2',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-31',
        allocations: [{ loanId: 'loan-2', component: 'INTEREST', amountPaise: rupeesToPaise('300') }],
      },
    ];

    const pos = computeLoanPosition(terms, events, '2026-01-31');
    assert.equal(pos.principalOutstandingPaise, rupeesToPaise('20000'));
    assert.equal(pos.interestAccruedPaise, rupeesToPaise('300'));
    assert.equal(pos.interestPaidPaise, rupeesToPaise('300'));
    assert.equal(pos.interestUnpaidPaise, 0n);
  });

  it('Case 3: Receive ₹11,000 split as ₹1,000 interest and ₹10,000 principal', () => {
    const terms: LoanTerms = {
      id: 'loan-3',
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

    const events: LedgerEvent[] = [
      {
        id: 'e1',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [{ loanId: 'loan-3', component: 'PRINCIPAL', amountPaise: rupeesToPaise('50000') }],
      },
      {
        id: 'e2',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-31',
        allocations: [
          { loanId: 'loan-3', component: 'INTEREST', amountPaise: rupeesToPaise('1000') },
          { loanId: 'loan-3', component: 'PRINCIPAL', amountPaise: rupeesToPaise('10000') },
        ],
      },
    ];

    const pos = computeLoanPosition(terms, events, '2026-01-31');
    assert.equal(pos.principalOutstandingPaise, rupeesToPaise('40000'));
    assert.equal(pos.interestPaidPaise, rupeesToPaise('1000'));
    assert.equal(pos.interestUnpaidPaise, 0n);
  });

  it('Case 4: Pay ₹5,300 split as ₹300 interest and ₹5,000 principal', () => {
    const terms: LoanTerms = {
      id: 'loan-4',
      direction: 'BORROWED',
      currency: 'INR',
      agreedPrincipalPaise: rupeesToPaise('20000'),
      interestMethod: 'REDUCING_SIMPLE',
      dayCountConvention: 'THIRTY_DAY_MONTH',
      includeStartDate: true,
      ratePeriods: [
        { effectiveFrom: '2026-01-01', ratePpm: percentToRatePpm('1.5'), ratePeriod: 'MONTHLY' },
      ],
    };

    const events: LedgerEvent[] = [
      {
        id: 'e1',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [{ loanId: 'loan-4', component: 'PRINCIPAL', amountPaise: rupeesToPaise('20000') }],
      },
      {
        id: 'e2',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-31',
        allocations: [
          { loanId: 'loan-4', component: 'INTEREST', amountPaise: rupeesToPaise('300') },
          { loanId: 'loan-4', component: 'PRINCIPAL', amountPaise: rupeesToPaise('5000') },
        ],
      },
    ];

    const pos = computeLoanPosition(terms, events, '2026-01-31');
    assert.equal(pos.principalOutstandingPaise, rupeesToPaise('15000'));
    assert.equal(pos.interestPaidPaise, rupeesToPaise('300'));
  });

  it('Case 6: Backdated principal repayment reduces future reducing-balance interest', () => {
    const terms: LoanTerms = {
      id: 'loan-6',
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

    // 15 days on ₹50,000 (= ₹500) + 15 days on ₹25,000 (= ₹250) = ₹750
    const events: LedgerEvent[] = [
      {
        id: 'e1',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [{ loanId: 'loan-6', component: 'PRINCIPAL', amountPaise: rupeesToPaise('50000') }],
      },
      {
        id: 'e2',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-16',
        allocations: [{ loanId: 'loan-6', component: 'PRINCIPAL', amountPaise: rupeesToPaise('25000') }],
      },
    ];

    const pos = computeLoanPosition(terms, events, '2026-01-31');
    assert.equal(pos.principalOutstandingPaise, rupeesToPaise('25000'));
    assert.equal(pos.interestAccruedPaise, rupeesToPaise('750'));
    assert.equal(pos.segments.length, 2);
  });

  it('Case 9a: Effective-dated rate change splits accrual accurately', () => {
    const terms: LoanTerms = {
      id: 'loan-rate',
      direction: 'LENT',
      currency: 'INR',
      agreedPrincipalPaise: rupeesToPaise('100000'),
      interestMethod: 'REDUCING_SIMPLE',
      dayCountConvention: 'THIRTY_DAY_MONTH',
      includeStartDate: true,
      ratePeriods: [
        { effectiveFrom: '2026-01-01', ratePpm: percentToRatePpm('1'), ratePeriod: 'MONTHLY' },
        { effectiveFrom: '2026-01-16', ratePpm: percentToRatePpm('2'), ratePeriod: 'MONTHLY' },
      ],
    };

    // 15 days @ 1% (= ₹500) + 15 days @ 2% (= ₹1,000) = ₹1,500
    const events: LedgerEvent[] = [
      {
        id: 'e1',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [{ loanId: 'loan-rate', component: 'PRINCIPAL', amountPaise: rupeesToPaise('100000') }],
      },
    ];

    const pos = computeLoanPosition(terms, events, '2026-01-31');
    assert.equal(pos.interestAccruedPaise, rupeesToPaise('1500'));
  });

  it('Case 9b: Immutable reversal excludes the reversed payment cleanly', () => {
    const terms: LoanTerms = {
      id: 'loan-rev',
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

    const events: LedgerEvent[] = [
      {
        id: 'e1',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [{ loanId: 'loan-rev', component: 'PRINCIPAL', amountPaise: rupeesToPaise('50000') }],
      },
      {
        id: 'e2',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-16',
        paymentMethod: 'CHEQUE',
        allocations: [{ loanId: 'loan-rev', component: 'PRINCIPAL', amountPaise: rupeesToPaise('25000') }],
      },
      {
        id: 'e3',
        type: 'REVERSAL',
        effectiveDate: '2026-01-18',
        reversesEventId: 'e2',
        note: 'Cheque bounced',
        allocations: [],
      },
    ];

    const pos = computeLoanPosition(terms, events, '2026-01-31');
    assert.equal(pos.principalOutstandingPaise, rupeesToPaise('50000'));
    assert.equal(pos.interestAccruedPaise, rupeesToPaise('1000'));
  });

  it('Waterfall allocator sends overpayment excess to UNALLOCATED_CREDIT', () => {
    const result = allocatePaymentWaterfall({
      totalPaymentPaise: rupeesToPaise('12500'),
      feesDuePaise: rupeesToPaise('200'),
      interestDuePaise: rupeesToPaise('1000'),
      principalOutstandingPaise: rupeesToPaise('10000'),
    });

    assert.equal(result.feePaise, rupeesToPaise('200'));
    assert.equal(result.interestPaise, rupeesToPaise('1000'));
    assert.equal(result.principalPaise, rupeesToPaise('10000'));
    assert.equal(result.unallocatedCreditPaise, rupeesToPaise('1300'));
  });

  it('strictly blocks overpayments while allowing exact and partial repayments', () => {
    const terms: LoanTerms = {
      id: 'loan-cap',
      direction: 'BORROWED',
      currency: 'INR',
      agreedPrincipalPaise: rupeesToPaise('10'),
      interestMethod: 'REDUCING_SIMPLE',
      dayCountConvention: 'THIRTY_DAY_MONTH',
      includeStartDate: true,
      ratePeriods: [
        { effectiveFrom: '2026-01-01', ratePpm: percentToRatePpm('0'), ratePeriod: 'MONTHLY' },
      ],
    };
    const events: LedgerEvent[] = [
      {
        id: 'e1',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [{ loanId: 'loan-cap', component: 'PRINCIPAL', amountPaise: rupeesToPaise('10') }],
      },
    ];
    const pos = computeLoanPosition(terms, events, '2026-01-10');

    // Repaying ₹11 on ₹10 borrowed MUST be blocked
    const overpay = validateRepaymentAgainstPosition(pos, {
      principalPaise: rupeesToPaise('11'),
      interestPaise: 0n,
      feePaise: 0n,
    });
    assert.equal(overpay.ok, false);
    assert.equal(overpay.maxPayablePaise, rupeesToPaise('10'));

    // Partial repayment of ₹4 MUST be allowed
    const partial = validateRepaymentAgainstPosition(pos, {
      principalPaise: rupeesToPaise('4'),
      interestPaise: 0n,
      feePaise: 0n,
    });
    assert.equal(partial.ok, true);
    if (partial.ok) {
      assert.equal(partial.remainingAfterPaymentPaise, rupeesToPaise('6'));
    }

    // Interest repayment exceeding ₹0 unpaid interest MUST be blocked
    const badInterest = validateRepaymentAgainstPosition(pos, {
      principalPaise: 0n,
      interestPaise: rupeesToPaise('1'),
      feePaise: 0n,
    });
    assert.equal(badInterest.ok, false);

    // Zero repayment MUST be blocked
    const zeroPay = validateRepaymentAgainstPosition(pos, {
      principalPaise: 0n,
      interestPaise: 0n,
      feePaise: 0n,
    });
    assert.equal(zeroPay.ok, false);
  });

  it('allows reversals only within the strict 2-minute window', () => {
    const recordedAt = '2026-12-28T09:00:00.000Z';
    const t0 = Date.parse(recordedAt);

    assert.equal(REVERSAL_WINDOW_MS, 120_000);
    assert.equal(canReverseEvent(recordedAt, t0), true);
    assert.equal(canReverseEvent(recordedAt, t0 + 119_999), true);
    assert.equal(getReversalRemainingMs(recordedAt, t0 + 60_000), 60_000);

    // At exactly 2:00 and after -> strictly blocked
    assert.equal(canReverseEvent(recordedAt, t0 + 120_000), false);
    assert.equal(canReverseEvent(recordedAt, t0 + 180_000), false);
    assert.equal(getReversalRemainingMs(recordedAt, t0 + 180_000), 0);
    assert.equal(canReverseEvent(undefined, t0), false);
  });
});
