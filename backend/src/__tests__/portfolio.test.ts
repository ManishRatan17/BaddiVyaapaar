import assert from 'node:assert/strict';
import { test } from 'node:test';
import { portfolio } from '../services/portfolio.ts';

const loan = {
  id: 'loan',
  person_id: 'person',
  direction: 'LENT',
  status: 'ACTIVE',
  interest_method: 'REDUCING_SIMPLE',
  calendar_month_proration: true,
  include_start_date: true,
  start_date: '2024-01-01',
  rates: [
    { date: '2024-01-01', period: 'MONTHLY', ppm: '20000' },
    { date: '2024-03-01', period: 'MONTHLY', ppm: '50000' },
    { date: '2027-01-01', period: 'MONTHLY', ppm: '70000' },
  ],
  movements: [
    { kind: 'DISBURSEMENT', component: 'PRINCIPAL', amount: '10000000', date: '2024-01-01' },
  ],
};
test('historical and future rates respect the requested calculation date', () => {
  const view = portfolio([loan], '2024-04-01');
  assert.equal(view.months['2024-01'].lentExpectedPaise, '200000');
  assert.equal(view.months.ALL.lentExpectedPaise, '500000');
  assert.equal(view.kpis.totalReceivableInterestUnpaidPaise, '900000');
  assert.equal(view.people.person.lentPaise, '10900000');
  assert.equal(view.reports['FY 2023-24'].principalDisbursedPaise, '10000000');
});
test('settled flat loan stops accruing after principal payoff', () => {
  const view = portfolio(
    [
      {
        ...loan,
        interest_method: 'FLAT_SIMPLE',
        status: 'SETTLED',
        movements: [
          ...loan.movements,
          { kind: 'REPAYMENT', component: 'PRINCIPAL', amount: '10000000', date: '2024-02-01' },
          { kind: 'REPAYMENT', component: 'INTEREST', amount: '200000', date: '2024-02-01' },
        ],
      },
    ],
    '2024-04-01',
  );
  assert.equal(view.positions.loan.settled, true);
  assert.equal(view.positions.loan.totalOutstandingPaise, '0');
  assert.equal(view.kpis.lentCount, 0);
  assert.equal(view.activity['2024-01'].loan.principalOutstandingPaise, '10000000');
  assert.equal(view.reports.ALL.interestCollectedPaise, '200000');
});
