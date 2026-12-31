import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeLoanPosition } from './interestEngine.ts';
import { percentToRatePpm, rupeesToPaise } from '../money.ts';
import { deriveLoanStatus, isLoanSettled } from './legacySettlement.ts';
import type { Direction, LedgerEvent, LoanTerms } from '../types.ts';

function makeTerms(direction: Direction): LoanTerms {
  return {
    id: `loan-${direction.toLowerCase()}`,
    direction,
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
}

describe('loan settlement logic (LENT & BORROWED)', () => {
  for (const direction of ['LENT', 'BORROWED'] as const) {
    it(`settles ${direction} loan only after principal + unpaid interest reach ₹0`, () => {
      const terms = makeTerms(direction);
      const disb: LedgerEvent = {
        id: 'ev-disb',
        type: 'DISBURSEMENT',
        effectiveDate: '2026-01-01',
        allocations: [
          { loanId: terms.id, component: 'PRINCIPAL', amountPaise: rupeesToPaise('10000') },
        ],
      };

      // After 1 month: ₹10,000 principal + ₹1,000 unpaid interest = ₹11,000 due
      const month1 = computeLoanPosition(terms, [disb], '2026-01-31');
      assert.equal(month1.totalOutstandingPaise, rupeesToPaise('11000'));
      assert.equal(isLoanSettled('ACTIVE', month1), false);
      assert.equal(deriveLoanStatus('ACTIVE', month1), 'ACTIVE');

      // Partial repayment: pay ₹1,000 interest + ₹5,000 principal -> ₹5,000 still due (ACTIVE)
      const partial: LedgerEvent = {
        id: 'ev-partial',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-31',
        allocations: [
          { loanId: terms.id, component: 'INTEREST', amountPaise: rupeesToPaise('1000') },
          { loanId: terms.id, component: 'PRINCIPAL', amountPaise: rupeesToPaise('5000') },
        ],
      };
      const afterPartial = computeLoanPosition(terms, [disb, partial], '2026-01-31');
      assert.equal(afterPartial.principalOutstandingPaise, rupeesToPaise('5000'));
      assert.equal(afterPartial.interestUnpaidPaise, 0n);
      assert.equal(isLoanSettled('ACTIVE', afterPartial), false);

      // Final repayment: clear remaining ₹5,000 principal -> ₹0 total due (SETTLED)
      const finalPay: LedgerEvent = {
        id: 'ev-final',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-31',
        allocations: [
          { loanId: terms.id, component: 'PRINCIPAL', amountPaise: rupeesToPaise('5000') },
        ],
      };
      const settledPos = computeLoanPosition(
        terms,
        [disb, partial, finalPay],
        '2026-01-31'
      );
      assert.equal(settledPos.principalOutstandingPaise, 0n);
      assert.equal(settledPos.interestUnpaidPaise, 0n);
      assert.equal(settledPos.totalOutstandingPaise, 0n);
      assert.equal(isLoanSettled('ACTIVE', settledPos), true);
      assert.equal(deriveLoanStatus('ACTIVE', settledPos), 'SETTLED');
    });
  }

  it('respects authoritative server SETTLED status and keeps active when ₹1 remains', () => {
    const terms = makeTerms('LENT');
    const disb: LedgerEvent = {
      id: 'ev-d',
      type: 'DISBURSEMENT',
      effectiveDate: '2026-01-01',
      allocations: [
        { loanId: terms.id, component: 'PRINCIPAL', amountPaise: rupeesToPaise('100') },
      ],
    };
    const almostPaid: LedgerEvent = {
      id: 'ev-almost',
      type: 'REPAYMENT',
      effectiveDate: '2026-01-01',
      allocations: [
        { loanId: terms.id, component: 'PRINCIPAL', amountPaise: rupeesToPaise('99') },
      ],
    };
    const pos = computeLoanPosition(terms, [disb, almostPaid], '2026-01-01');
    assert.equal(isLoanSettled('ACTIVE', pos), false);
    assert.equal(isLoanSettled('SETTLED', pos), true);
  });
});
