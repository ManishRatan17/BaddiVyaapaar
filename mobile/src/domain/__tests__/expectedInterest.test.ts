import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  computeMonthlyInterestPaise,
  computeTotalExpectedMonthlyInterestPaise,
} from '../expectedInterest.ts';
import { percentToRatePpm, rupeesToPaise } from '../money.ts';

describe('expected monthly simple interest', () => {
  it('computes exact monthly interest for MONTHLY and ANNUAL rates', () => {
    // ₹50,000 at 2% /mo -> ₹1,000 /mo
    assert.equal(
      computeMonthlyInterestPaise(rupeesToPaise('50000'), percentToRatePpm('2'), 'MONTHLY'),
      rupeesToPaise('1000')
    );

    // ₹10,000 at 10% /mo -> ₹1,000 /mo
    assert.equal(
      computeMonthlyInterestPaise(rupeesToPaise('10000'), percentToRatePpm('10'), 'MONTHLY'),
      rupeesToPaise('1000')
    );

    // ₹1,20,000 at 12% /yr -> ₹1,200 /mo
    assert.equal(
      computeMonthlyInterestPaise(rupeesToPaise('120000'), percentToRatePpm('12'), 'ANNUAL'),
      rupeesToPaise('1200')
    );

    // ₹2,083.33 at 2% /mo -> ₹41.67 /mo (rounded half-up to exact paise)
    assert.equal(
      computeMonthlyInterestPaise(rupeesToPaise('2083.33'), percentToRatePpm('2'), 'MONTHLY'),
      rupeesToPaise('41.67')
    );
  });

  it('returns 0 for settled/zero principal and sums across active lendings', () => {
    assert.equal(
      computeMonthlyInterestPaise(0n, percentToRatePpm('2'), 'MONTHLY'),
      0n
    );

    const total = computeTotalExpectedMonthlyInterestPaise([
      {
        principalOutstandingPaise: rupeesToPaise('50000'),
        ratePpm: percentToRatePpm('2'),
        ratePeriod: 'MONTHLY',
      },
      {
        principalOutstandingPaise: rupeesToPaise('35000'),
        ratePpm: percentToRatePpm('2.5'),
        ratePeriod: 'MONTHLY',
      },
      {
        principalOutstandingPaise: 0n,
        ratePpm: percentToRatePpm('3'),
        ratePeriod: 'MONTHLY',
      },
    ]);
    // ₹1,000 + ₹875 + ₹0 = ₹1,875
    assert.equal(total, rupeesToPaise('1875'));
  });
});
