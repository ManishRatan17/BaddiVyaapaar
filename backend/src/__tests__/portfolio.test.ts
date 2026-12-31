import assert from 'node:assert/strict';
import { test } from 'node:test';
import { portfolio } from '../services/portfolio.ts';

test('BUG-03: one invalid loan does not break the entire portfolio report or pollute totals', () => {
  const healthyLoan = {
    id: 'loan-healthy',
    person_id: 'person-1',
    direction: 'LENT',
    status: 'ACTIVE',
    start_date: '2026-01-01',
    interest_method: 'REDUCING_SIMPLE',
    day_count_convention: 'ACTUAL_ACTUAL',
    include_start_date: true,
    calendar_month_proration: true,
    rates: [{ date: '2026-01-01', ppm: '20000', period: 'MONTHLY' }],
    movements: [
      { date: '2026-01-01', kind: 'DISBURSEMENT', component: 'PRINCIPAL', amount: '1000000' },
    ],
  };

  const corruptLoan = {
    id: 'loan-missing-rate',
    person_id: 'person-2',
    direction: 'LENT',
    status: 'ACTIVE',
    start_date: '2026-01-01',
    interest_method: 'REDUCING_SIMPLE',
    day_count_convention: 'ACTUAL_ACTUAL',
    include_start_date: true,
    calendar_month_proration: true,
    rates: [],
    movements: [
      { date: '2026-01-01', kind: 'DISBURSEMENT', component: 'PRINCIPAL', amount: '500000' },
    ],
  };

  const result = portfolio([healthyLoan, corruptLoan], '2026-02-01');

  // Healthy loan is still returned with exact balances.
  assert.equal(result.kpis.lentCount, 1);
  assert.equal(result.kpis.totalReceivablePrincipalPaise, '1000000');
  assert.equal(result.kpis.totalReceivableInterestUnpaidPaise, '20000');
  assert.equal(result.kpis.totalReceivablePaise, '1020000');
  assert.ok(result.positions['loan-healthy']);
  assert.equal(result.positions['loan-missing-rate'], undefined);

  // Corrupt loan is reported honestly and does not pollute cash-flow reports.
  assert.deepEqual(result.invalidLoans, [
    { loanId: 'loan-missing-rate', code: 'MISSING_RATE' },
  ]);
  assert.equal(result.reports.ALL.principalDisbursedPaise, '1000000');
});

test('BUG-11 & BUG-12: historical monthly expected interest uses the rate active on that month, not later/future rates', () => {
  const loan = {
    id: 'loan-rate-history',
    person_id: 'person-1',
    direction: 'LENT',
    status: 'ACTIVE',
    start_date: '2026-01-01',
    interest_method: 'REDUCING_SIMPLE',
    day_count_convention: 'ACTUAL_ACTUAL',
    include_start_date: true,
    calendar_month_proration: true,
    rates: [
      { date: '2026-01-01', ppm: '20000', period: 'MONTHLY' }, // 2%/mo
      { date: '2026-03-01', ppm: '50000', period: 'MONTHLY' }, // 5%/mo
      { date: '2026-06-01', ppm: '100000', period: 'MONTHLY' }, // 10%/mo (future relative to 2026-04-01)
    ],
    movements: [
      { date: '2026-01-01', kind: 'DISBURSEMENT', component: 'PRINCIPAL', amount: '1000000' }, // ₹10,000
    ],
  };

  const result = portfolio([loan], '2026-04-01');

  // Jan & Feb expected monthly interest must use 2%/mo = ₹200 (20000 paise), NOT 5% or 10%.
  assert.equal(result.months['2026-01'].lentExpectedPaise, '20000');
  assert.equal(result.months['2026-02'].lentExpectedPaise, '20000');
  // Mar & Apr (today) must use 5%/mo = ₹500 (50000 paise), NOT future 10%.
  assert.equal(result.months['2026-03'].lentExpectedPaise, '50000');
  assert.equal(result.months['2026-04'].lentExpectedPaise, '50000');
  assert.equal(result.months.ALL.lentExpectedPaise, '50000');
});
