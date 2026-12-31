import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allocate, position } from '../services/interest.ts';

const date = '2024-01-01';
const rates = [{ date, ppm: '100000', period: 'MONTHLY' }];
const opening = { date, amount: '1000000', kind: 'DISBURSEMENT', component: 'PRINCIPAL' };

test('T01–03 simple monthly interest and interest-first repayments', () => {
  const due = position(date, rates, [opening], '2024-04-01');
  assert.equal(due.totalDuePaise, '1300000');
  assert.deepEqual(allocate(due, 150000n), { interestPaise: '150000', principalPaise: '0' });
  assert.deepEqual(allocate(due, 400000n), { interestPaise: '300000', principalPaise: '100000' });
  assert.throws(() => allocate(due, 1300001n), /OVERPAYMENT/);
  assert.equal(
    position(
      date,
      rates,
      [
        opening,
        { date: '2024-04-01', kind: 'REPAYMENT', amount: '100000', component: 'PRINCIPAL' },
        { date: '2024-04-01', kind: 'REPAYMENT', amount: '300000', component: 'INTEREST' },
      ],
      '2024-05-01',
    ).totalDuePaise,
    '990000',
  );
});

test('calendar proration, leap day, rate segments, half paise and large values', () => {
  const end = '2024-02-15';
  assert.equal(position(date, rates, [opening], end).interestPaise, '148276');
  assert.equal(
    position(
      date,
      [...rates, { ...rates[0], date: '2024-02-01', ppm: '50000' }],
      [opening],
      '2024-03-01',
    ).interestPaise,
    '150000',
  );
  assert.equal(position(date, rates, [{ ...opening, amount: '5' }], '2024-02-01').interestPaise, '1');
  assert.equal(
    position(date, rates, [{ ...opening, amount: '9007199254740993' }], date).totalDuePaise,
    '9007199254740993',
  );
});

test('legacy day counts retain independent denominators', () => {
  for (const [convention, expected] of [
    ['ACTUAL_365', '101918'],
    ['ACTUAL_ACTUAL', '101639'],
    ['THIRTY_DAY_MONTH', '103333'],
  ]) {
    assert.equal(
      position(date, rates, [opening], '2024-02-01', { convention, flat: false, includeStart: true })
        .interestPaise,
      expected,
    );
  }
});

test('BUG-01: calendar-month proration supports ANNUAL and MONTHLY rates identically', () => {
  const monthly2Pct = position(
    '2026-01-01',
    [{ date: '2026-01-01', ppm: '20000', period: 'MONTHLY' }],
    [{ date: '2026-01-01', amount: '1000000', kind: 'DISBURSEMENT', component: 'PRINCIPAL' }],
    '2026-04-01',
  );
  const annual24Pct = position(
    '2026-01-01',
    [{ date: '2026-01-01', ppm: '240000', period: 'ANNUAL' }],
    [{ date: '2026-01-01', amount: '1000000', kind: 'DISBURSEMENT', component: 'PRINCIPAL' }],
    '2026-04-01',
  );
  assert.equal(monthly2Pct.interestPaise, '60000');
  assert.equal(annual24Pct.interestPaise, monthly2Pct.interestPaise);

  // Switching from MONTHLY to ANNUAL mid-loan must remain readable and exact.
  const switched = position(
    '2026-01-01',
    [
      { date: '2026-01-01', ppm: '20000', period: 'MONTHLY' },
      { date: '2026-03-01', ppm: '120000', period: 'ANNUAL' },
    ],
    [{ date: '2026-01-01', amount: '1000000', kind: 'DISBURSEMENT', component: 'PRINCIPAL' }],
    '2026-04-01',
  );
  // Jan->Mar: 2 months @ 2%/mo = ₹400; Mar->Apr: 1 month @ 12%/yr (1%/mo) = ₹100; total = ₹500
  assert.equal(switched.interestPaise, '50000');

  assert.throws(
    () =>
      position(
        '2026-01-01',
        [{ date: '2026-01-01', ppm: '20000', period: 'WEEKLY' }],
        [{ date: '2026-01-01', amount: '1000000', kind: 'DISBURSEMENT', component: 'PRINCIPAL' }],
        '2026-02-01',
      ),
    /UNSUPPORTED_RATE/,
  );
});

test('BUG-04: same-date rate changes apply deterministically and invalid retroactive rate throws INVALID_HISTORY', () => {
  const movements = [
    { date: '2026-01-01', amount: '1000000', kind: 'DISBURSEMENT', component: 'PRINCIPAL' },
    { date: '2026-02-01', amount: '20000', kind: 'REPAYMENT', component: 'INTEREST' },
  ];
  // Rate reduced retroactively on 2026-01-15 to 0%: accrued = ₹100 < paid ₹200 -> INVALID_HISTORY
  assert.throws(
    () =>
      position(
        '2026-01-01',
        [
          { date: '2026-01-01', ppm: '20000', period: 'MONTHLY' },
          { date: '2026-01-15', ppm: '0', period: 'MONTHLY' },
        ],
        movements,
        '2026-03-01',
      ),
    /INVALID_HISTORY/,
  );

  // Rate changed on same date as repayment (2026-02-01): Jan->Feb accrues ₹200, then Feb->Mar @ 1% accrues ₹100.
  const sameDate = position(
    '2026-01-01',
    [
      { date: '2026-01-01', ppm: '20000', period: 'MONTHLY' },
      { date: '2026-02-01', ppm: '10000', period: 'MONTHLY' },
    ],
    movements,
    '2026-03-01',
  );
  assert.equal(sameDate.interestPaise, '10000');
});

test('BUG-05 & BUG-06: FLAT_SIMPLE stops accruing after settlement and matches shared parity matrix', () => {
  const flatRates = [{ date: '2026-01-01', ppm: '20000', period: 'MONTHLY' }];
  const flatTerms = { convention: 'CALENDAR_MONTH', flat: true, includeStart: true };
  const flatMovements = [
    { date: '2026-01-01', amount: '1000000', kind: 'DISBURSEMENT', component: 'PRINCIPAL' },
    { date: '2026-02-01', amount: '20000', kind: 'REPAYMENT', component: 'INTEREST' },
    { date: '2026-02-01', amount: '400000', kind: 'REPAYMENT', component: 'PRINCIPAL' },
    { date: '2026-03-01', amount: '20000', kind: 'REPAYMENT', component: 'INTEREST' },
    { date: '2026-03-01', amount: '600000', kind: 'REPAYMENT', component: 'PRINCIPAL' },
  ];

  // Undisbursed loan accrues ₹0.
  assert.deepEqual(position('2026-01-01', flatRates, [], '2026-04-01', flatTerms), {
    principalPaise: '0',
    interestPaise: '0',
    totalDuePaise: '0',
  });

  // After full settlement on 2026-03-01, zero further accrual on future dates.
  for (const futureDate of ['2026-03-01', '2026-04-01', '2026-06-01', '2027-03-01']) {
    assert.deepEqual(position('2026-01-01', flatRates, flatMovements, futureDate, flatTerms), {
      principalPaise: '0',
      interestPaise: '0',
      totalDuePaise: '0',
    });
  }

  // Shared parity checks (same expected outputs as mobile interestEngine.test.ts).
  assert.deepEqual(position(date, rates, [opening], '2024-02-15'), {
    principalPaise: '1000000',
    interestPaise: '148276',
    totalDuePaise: '1148276',
  });
  assert.deepEqual(
    position(
      '2026-01-01',
      [{ date: '2026-01-01', ppm: '240000', period: 'ANNUAL' }],
      [{ date: '2026-01-01', amount: '1000000', kind: 'DISBURSEMENT', component: 'PRINCIPAL' }],
      '2026-04-01',
    ),
    {
      principalPaise: '1000000',
      interestPaise: '60000',
      totalDuePaise: '1060000',
    },
  );
});
