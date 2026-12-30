import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { percentToRatePpm, rupeesToPaise } from '../money.ts';
import type { LedgerEvent } from '../types.ts';
import {
  assertOnOrAfterDate,
  canDeletePerson,
  findDuplicatePerson,
  findDuplicateReference,
  isLargeAmount,
  validateIndianPhone,
  validateInterestRate,
} from '../validations.ts';

describe('app-wide validations', () => {
  it('blocks dates before loan start date', () => {
    assert.doesNotThrow(() =>
      assertOnOrAfterDate('2026-01-15', '2026-01-01', 'Payment date', 'loan start date')
    );
    assert.throws(
      () =>
        assertOnOrAfterDate('2025-12-31', '2026-01-01', 'Payment date', 'loan start date'),
      /cannot be before loan start date/
    );
  });

  it('validates interest rate bounds and warns on high rates', () => {
    assert.equal(validateInterestRate(percentToRatePpm('2'), 'MONTHLY').ok, true);
    assert.equal(validateInterestRate(percentToRatePpm('105'), 'ANNUAL').ok, false);

    const highMonthly = validateInterestRate(percentToRatePpm('20'), 'MONTHLY');
    assert.equal(highMonthly.ok, true);
    if (highMonthly.ok) assert.ok(highMonthly.warning);

    const highAnnual = validateInterestRate(percentToRatePpm('75'), 'ANNUAL');
    assert.equal(highAnnual.ok, true);
    if (highAnnual.ok) assert.ok(highAnnual.warning);
  });

  it('flags large amounts >= ₹10,00,000 for typo confirmation', () => {
    assert.equal(isLargeAmount(rupeesToPaise('999999')), false);
    assert.equal(isLargeAmount(rupeesToPaise('1000000')), true);
  });

  it('validates and normalizes Indian phone numbers', () => {
    assert.deepEqual(validateIndianPhone(''), { ok: true, normalized: undefined });
    assert.deepEqual(validateIndianPhone('+91 98765-43210'), {
      ok: true,
      normalized: '9876543210',
    });
    assert.equal(validateIndianPhone('1234567890').ok, false);
    assert.equal(validateIndianPhone('98765').ok, false);
  });

  it('detects duplicate person names and phones', () => {
    const existing = [{ name: 'Ramesh Kumar', phone: '9876543210' }];
    assert.ok(findDuplicatePerson('ramesh kumar', undefined, existing));
    assert.ok(findDuplicatePerson('Other Name', '9876543210', existing));
    assert.equal(findDuplicatePerson('Suresh', '9123456789', existing), null);
  });

  it('detects duplicate active UTR/reference numbers', () => {
    const events: LedgerEvent[] = [
      {
        id: 'e1',
        type: 'REPAYMENT',
        effectiveDate: '2026-01-10',
        referenceNo: 'UTR12345',
        allocations: [],
      },
    ];
    assert.ok(findDuplicateReference('utr12345', events));
    assert.equal(findDuplicateReference('UTR99999', events), null);
  });

  it('strictly blocks deleting a person with due payments or active loans', () => {
    const blockedDue = canDeletePerson('Ramesh', [
      {
        status: 'ACTIVE',
        totalOutstandingPaise: rupeesToPaise('5000'),
        principalOutstandingPaise: rupeesToPaise('5000'),
        interestUnpaidPaise: 0n,
      },
    ]);
    assert.equal(blockedDue.ok, false);
    if (!blockedDue.ok) assert.match(blockedDue.error, /₹5,000/);

    const blockedActive = canDeletePerson('Suresh', [
      {
        status: 'ACTIVE',
        totalOutstandingPaise: 0n,
        principalOutstandingPaise: 0n,
        interestUnpaidPaise: 0n,
      },
    ]);
    assert.equal(blockedActive.ok, false);
    if (!blockedActive.ok) assert.match(blockedActive.error, /active ongoing/i);

    const allowed = canDeletePerson('Anita', [
      {
        status: 'SETTLED',
        totalOutstandingPaise: 0n,
        principalOutstandingPaise: 0n,
        interestUnpaidPaise: 0n,
      },
    ]);
    assert.equal(allowed.ok, true);
  });
});
