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
