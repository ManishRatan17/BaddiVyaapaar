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
  computeLoanPosition,
  validateRepaymentAgainstPosition,
} from './interestEngine.ts';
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

  it('Roadmap v2 T01-T03 & T05: ₹10,000 @ 10%/mo non-compounding simple interest & interest-first waterfall', () => {
    const terms: LoanTerms = {
      id: 'roadmap-t01',
      direction: 'LENT',
      currency: 'INR',
      agreedPrincipalPaise: rupeesToPaise('10000'),
      interestMethod: 'REDUCING_SIMPLE',
      dayCountConvention: 'THIRTY_DAY_MONTH',
      includeStartDate: true,
      ratePeriods: [
        {
          effectiveFrom: '2026-01-01',
          ratePpm: percentToRatePpm('10'),
          ratePeriod: 'MONTHLY',
        },
      ],
    };

    const disb: LedgerEvent = {
      id: 'disb-t01',
      type: 'DISBURSEMENT',
      effectiveDate: '2026-01-01',
      allocations: [
        { loanId: 'roadmap-t01', component: 'PRINCIPAL', amountPaise: rupeesToPaise('10000') },
      ],
    };

    // T01: 3 complete months unpaid (90 days on 30-day convention -> 2026-04-01)
    // Non-compounding: ₹10,000 principal + ₹3,000 interest = ₹13,000 due (NOT compounding on ₹13,000)
    const after3Months = computeLoanPosition(terms, [disb], '2026-04-01');
    assert.equal(after3Months.principalOutstandingPaise, rupeesToPaise('10000'));
    assert.equal(after3Months.interestAccruedPaise, rupeesToPaise('3000'));
    assert.equal(after3Months.interestUnpaidPaise, rupeesToPaise('3000'));
    assert.equal(after3Months.totalOutstandingPaise, rupeesToPaise('13000'));

    // T02: Pay ₹1,500 against ₹3,000 unpaid interest -> principal stays ₹10,000, interest due ₹1,500
    const split1500 = allocatePaymentWaterfall({
      totalPaymentPaise: rupeesToPaise('1500'),
      feesDuePaise: 0n,
      interestDuePaise: after3Months.interestUnpaidPaise,
      principalOutstandingPaise: after3Months.principalOutstandingPaise,
    });
    assert.equal(split1500.interestPaise, rupeesToPaise('1500'));
    assert.equal(split1500.principalPaise, 0n);

    const pay1500Event: LedgerEvent = {
      id: 'pay-t02',
      type: 'REPAYMENT',
      effectiveDate: '2026-04-01',
      allocations: [
        { loanId: 'roadmap-t01', component: 'INTEREST', amountPaise: split1500.interestPaise },
      ],
    };
    const afterPay1500 = computeLoanPosition(terms, [disb, pay1500Event], '2026-04-01');
    assert.equal(afterPay1500.principalOutstandingPaise, rupeesToPaise('10000'));
    assert.equal(afterPay1500.interestUnpaidPaise, rupeesToPaise('1500'));
    assert.equal(afterPay1500.totalOutstandingPaise, rupeesToPaise('11500'));

    // T03: Pay ₹4,000 against ₹3,000 unpaid interest -> ₹3,000 clears interest, ₹1,000 reduces principal to ₹9,000
    const split4000 = allocatePaymentWaterfall({
      totalPaymentPaise: rupeesToPaise('4000'),
      feesDuePaise: 0n,
      interestDuePaise: after3Months.interestUnpaidPaise,
      principalOutstandingPaise: after3Months.principalOutstandingPaise,
    });
    assert.equal(split4000.interestPaise, rupeesToPaise('3000'));
    assert.equal(split4000.principalPaise, rupeesToPaise('1000'));

    const pay4000Event: LedgerEvent = {
      id: 'pay-t03',
      type: 'REPAYMENT',
      effectiveDate: '2026-04-01',
      allocations: [
        { loanId: 'roadmap-t01', component: 'INTEREST', amountPaise: split4000.interestPaise },
        { loanId: 'roadmap-t01', component: 'PRINCIPAL', amountPaise: split4000.principalPaise },
      ],
    };
    const afterPay4000 = computeLoanPosition(terms, [disb, pay4000Event], '2026-04-01');
    assert.equal(afterPay4000.principalOutstandingPaise, rupeesToPaise('9000'));
    assert.equal(afterPay4000.interestUnpaidPaise, 0n);

    // T05: 1 month later (30 days), simple interest accrues on remaining ₹9,000 (₹900), loan stays active
    const month4 = computeLoanPosition(terms, [disb, pay4000Event], '2026-05-01');
    assert.equal(month4.principalOutstandingPaise, rupeesToPaise('9000'));
    assert.equal(month4.interestUnpaidPaise, rupeesToPaise('900'));
    assert.equal(month4.totalOutstandingPaise, rupeesToPaise('9900'));
  });

  it('BUG-01: calendarMonthProration supports ANNUAL and MONTHLY rates identically', () => {
    const baseTerms: Omit<LoanTerms, 'ratePeriods'> = {
      id: 'bug01-loan',
      direction: 'LENT',
      currency: 'INR',
      agreedPrincipalPaise: rupeesToPaise('10000'),
      interestMethod: 'REDUCING_SIMPLE',
      dayCountConvention: 'ACTUAL_ACTUAL',
      calendarMonthProration: true,
      includeStartDate: true,
    };
    const disb: LedgerEvent = {
      id: 'disb-bug01',
      type: 'DISBURSEMENT',
      effectiveDate: '2026-01-01',
      allocations: [
        { loanId: 'bug01-loan', component: 'PRINCIPAL', amountPaise: rupeesToPaise('10000') },
      ],
    };

    const monthly2 = computeLoanPosition(
      {
        ...baseTerms,
        ratePeriods: [{ effectiveFrom: '2026-01-01', ratePpm: percentToRatePpm('2'), ratePeriod: 'MONTHLY' }],
      },
      [disb],
      '2026-04-01'
    );
    const annual24 = computeLoanPosition(
      {
        ...baseTerms,
        ratePeriods: [{ effectiveFrom: '2026-01-01', ratePpm: percentToRatePpm('24'), ratePeriod: 'ANNUAL' }],
      },
      [disb],
      '2026-04-01'
    );
    assert.equal(monthly2.interestAccruedPaise, rupeesToPaise('600'));
    assert.equal(annual24.interestAccruedPaise, monthly2.interestAccruedPaise);

    // Switching from 2%/mo to 12%/yr (1%/mo) on 2026-03-01 -> ₹400 + ₹100 = ₹500
    const switched = computeLoanPosition(
      {
        ...baseTerms,
        ratePeriods: [
          { effectiveFrom: '2026-01-01', ratePpm: percentToRatePpm('2'), ratePeriod: 'MONTHLY' },
          { effectiveFrom: '2026-03-01', ratePpm: percentToRatePpm('12'), ratePeriod: 'ANNUAL' },
        ],
      },
      [disb],
      '2026-04-01'
    );
    assert.equal(switched.interestAccruedPaise, rupeesToPaise('500'));
  });

  it('BUG-05: FLAT_SIMPLE loan stops accruing interest after full settlement and when undisbursed', () => {
    const terms: LoanTerms = {
      id: 'bug05-flat',
      direction: 'LENT',
      currency: 'INR',
      agreedPrincipalPaise: rupeesToPaise('10000'),
      interestMethod: 'FLAT_SIMPLE',
      dayCountConvention: 'ACTUAL_ACTUAL',
      calendarMonthProration: true,
      includeStartDate: true,
      ratePeriods: [
        { effectiveFrom: '2026-01-01', ratePpm: percentToRatePpm('2'), ratePeriod: 'MONTHLY' },
      ],
    };

    // Undisbursed loan must accrue ₹0 interest (must not fall back to agreedPrincipalPaise).
    const undisbursed = computeLoanPosition(terms, [], '2026-04-01');
    assert.equal(undisbursed.interestAccruedPaise, 0n);
    assert.equal(undisbursed.totalOutstandingPaise, 0n);

    const events: LedgerEvent[] = [
      {
        id: 'disb-flat',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [
          { loanId: 'bug05-flat', component: 'PRINCIPAL', amountPaise: rupeesToPaise('10000') },
        ],
      },
      // Partial repayment on 2026-02-01: ₹200 interest + ₹4,000 principal (₹6,000 principal left)
      {
        id: 'pay-partial',
        type: 'REPAYMENT',
        effectiveDate: '2026-02-01',
        allocations: [
          { loanId: 'bug05-flat', component: 'INTEREST', amountPaise: rupeesToPaise('200') },
          { loanId: 'bug05-flat', component: 'PRINCIPAL', amountPaise: rupeesToPaise('4000') },
        ],
      },
      // Full settlement on 2026-03-01: FLAT interest for Feb is ₹200 (on ₹10,000 disbursed) + ₹6,000 principal
      {
        id: 'pay-settle',
        type: 'REPAYMENT',
        effectiveDate: '2026-03-01',
        allocations: [
          { loanId: 'bug05-flat', component: 'INTEREST', amountPaise: rupeesToPaise('200') },
          { loanId: 'bug05-flat', component: 'PRINCIPAL', amountPaise: rupeesToPaise('6000') },
        ],
      },
    ];

    // While principal > 0, flat interest accrues on full ₹10,000 disbursed (₹200/mo -> ₹400 by 2026-03-01).
    const atSettlement = computeLoanPosition(terms, events, '2026-03-01');
    assert.equal(atSettlement.principalOutstandingPaise, 0n);
    assert.equal(atSettlement.interestAccruedPaise, rupeesToPaise('400'));
    assert.equal(atSettlement.interestUnpaidPaise, 0n);
    assert.equal(atSettlement.totalOutstandingPaise, 0n);

    // 1 month, 3 months, and 1 year AFTER settlement: ZERO further accrual.
    for (const futureDate of ['2026-04-01', '2026-06-01', '2027-03-01']) {
      const later = computeLoanPosition(terms, events, futureDate);
      assert.equal(later.principalOutstandingPaise, 0n);
      assert.equal(later.interestAccruedPaise, rupeesToPaise('400'));
      assert.equal(later.interestUnpaidPaise, 0n);
      assert.equal(later.totalOutstandingPaise, 0n);
    }
  });

  it('BUG-06: shared parity matrix matches backend position() across conventions and rates', () => {
    const cases: Array<{
      name: string;
      terms: LoanTerms;
      events: LedgerEvent[];
      asOf: string;
      expectedPrincipal: bigint;
      expectedInterest: bigint;
    }> = [
      {
        name: 'CALENDAR_MONTH leap Feb reducing MONTHLY',
        terms: {
          id: 'p1',
          direction: 'LENT',
          currency: 'INR',
          agreedPrincipalPaise: 1000000n,
          interestMethod: 'REDUCING_SIMPLE',
          dayCountConvention: 'ACTUAL_ACTUAL',
          calendarMonthProration: true,
          includeStartDate: true,
          ratePeriods: [{ effectiveFrom: '2024-01-01', ratePpm: 100000n, ratePeriod: 'MONTHLY' }],
        },
        events: [
          {
            id: 'e1',
            type: 'DISBURSEMENT',
            effectiveDate: '2024-01-01',
            allocations: [{ loanId: 'p1', component: 'PRINCIPAL', amountPaise: 1000000n }],
          },
        ],
        asOf: '2024-02-15',
        expectedPrincipal: 1000000n,
        expectedInterest: 148276n,
      },
      {
        name: 'ACTUAL_365 MONTHLY 1 month',
        terms: {
          id: 'p2',
          direction: 'LENT',
          currency: 'INR',
          agreedPrincipalPaise: 1000000n,
          interestMethod: 'REDUCING_SIMPLE',
          dayCountConvention: 'ACTUAL_365',
          calendarMonthProration: false,
          includeStartDate: true,
          ratePeriods: [{ effectiveFrom: '2024-01-01', ratePpm: 100000n, ratePeriod: 'MONTHLY' }],
        },
        events: [
          {
            id: 'e2',
            type: 'DISBURSEMENT',
            effectiveDate: '2024-01-01',
            allocations: [{ loanId: 'p2', component: 'PRINCIPAL', amountPaise: 1000000n }],
          },
        ],
        asOf: '2024-02-01',
        expectedPrincipal: 1000000n,
        expectedInterest: 101918n,
      },
      {
        name: 'ACTUAL_ACTUAL MONTHLY 1 month leap year',
        terms: {
          id: 'p3',
          direction: 'LENT',
          currency: 'INR',
          agreedPrincipalPaise: 1000000n,
          interestMethod: 'REDUCING_SIMPLE',
          dayCountConvention: 'ACTUAL_ACTUAL',
          calendarMonthProration: false,
          includeStartDate: true,
          ratePeriods: [{ effectiveFrom: '2024-01-01', ratePpm: 100000n, ratePeriod: 'MONTHLY' }],
        },
        events: [
          {
            id: 'e3',
            type: 'DISBURSEMENT',
            effectiveDate: '2024-01-01',
            allocations: [{ loanId: 'p3', component: 'PRINCIPAL', amountPaise: 1000000n }],
          },
        ],
        asOf: '2024-02-01',
        expectedPrincipal: 1000000n,
        expectedInterest: 101639n,
      },
      {
        name: 'THIRTY_DAY_MONTH MONTHLY 1 month',
        terms: {
          id: 'p4',
          direction: 'LENT',
          currency: 'INR',
          agreedPrincipalPaise: 1000000n,
          interestMethod: 'REDUCING_SIMPLE',
          dayCountConvention: 'THIRTY_DAY_MONTH',
          calendarMonthProration: false,
          includeStartDate: true,
          ratePeriods: [{ effectiveFrom: '2024-01-01', ratePpm: 100000n, ratePeriod: 'MONTHLY' }],
        },
        events: [
          {
            id: 'e4',
            type: 'DISBURSEMENT',
            effectiveDate: '2024-01-01',
            allocations: [{ loanId: 'p4', component: 'PRINCIPAL', amountPaise: 1000000n }],
          },
        ],
        asOf: '2024-02-01',
        expectedPrincipal: 1000000n,
        expectedInterest: 103333n,
      },
      {
        name: 'CALENDAR_MONTH ANNUAL 24% == 2%/mo',
        terms: {
          id: 'p5',
          direction: 'BORROWED',
          currency: 'INR',
          agreedPrincipalPaise: 1000000n,
          interestMethod: 'REDUCING_SIMPLE',
          dayCountConvention: 'ACTUAL_ACTUAL',
          calendarMonthProration: true,
          includeStartDate: true,
          ratePeriods: [{ effectiveFrom: '2026-01-01', ratePpm: 240000n, ratePeriod: 'ANNUAL' }],
        },
        events: [
          {
            id: 'e5',
            type: 'DISBURSEMENT',
            effectiveDate: '2026-01-01',
            allocations: [{ loanId: 'p5', component: 'PRINCIPAL', amountPaise: 1000000n }],
          },
        ],
        asOf: '2026-04-01',
        expectedPrincipal: 1000000n,
        expectedInterest: 60000n,
      },
    ];

    for (const c of cases) {
      const pos = computeLoanPosition(c.terms, c.events, c.asOf);
      assert.equal(pos.principalOutstandingPaise, c.expectedPrincipal, c.name);
      assert.equal(pos.interestUnpaidPaise, c.expectedInterest, c.name);
      assert.equal(
        pos.totalOutstandingPaise,
        c.expectedPrincipal + c.expectedInterest,
        c.name
      );
    }
  });
});
