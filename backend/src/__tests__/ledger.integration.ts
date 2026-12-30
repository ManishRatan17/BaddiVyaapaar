import assert from 'node:assert/strict';
import Fastify from 'fastify';
import pg from 'pg';
import { registerLedger } from '../ledgerApi.ts';

export async function exerciseApi(url: string) {
  const start = () => {
    const app = Fastify();
    const pool = new pg.Pool({ connectionString: url, max: 4 });
    app.addHook('onClose', async () => pool.end());
    registerLedger(app, pool, (header) =>
      header === 'Bearer alpha' ? 'a' : header === 'Bearer beta' ? 'b' : null,
    );
    return app;
  };
  let app = start();
  async function call(path: string, body?: object, key = 'test', status = 200, token = 'alpha') {
    const response = await app.inject({
      url: '/api/v1/' + path,
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, 'idempotency-key': key },
      payload: body,
    });
    assert.equal(response.statusCode, status, path + ' ' + response.body);
    return response.json();
  }
  try {
    await call('people', undefined, '', 401, 'invalid');
    await call('transactions', { type: 'REVERSAL' }, 'no-reversal', 404);
    assert.equal((await call('loans/l')).totalDuePaise, '1100000');
    const legacy = await call('reports/accounts');
    assert.equal(legacy.reconciled, false);
    assert.equal(legacy.unassigned.paidPaise, '1100000');
    assert.equal(legacy.unassigned.receivedPaise, '0');
    const person = await call('people', { name: 'Asha' }, 'p', 201);
    const account = await call('accounts/legacy-bank');
    const other=await call('reports/accounts',undefined,'',200,'beta');
    assert.equal(other.balances.find((b:{accountType:string})=>b.accountType==='BANK').currentBalancePaise,'15000');
    await call('accounts',{ name:'Bank',accountType:'BANK',openingBalancePaise:'2000000'},'a',410);
    const input = {
      personId: person.id,
      accountId: account.id,
      amountPaise: '1000000',
      monthlyRatePpm: '100000',
      effectiveDate: '2024-01-01',
      direction: 'LENT',
      maturityDate: '2024-02-01',
    };
    const loan = await call('loans', input, 'loan', 201);
    const path = 'loans/' + loan.id;
    const pay = path + '/repayments';
    assert.equal((await call(path + '?asOf=2024-04-01')).totalDuePaise, '1300000');
    await call(path, undefined, '', 404, 'beta');
    await call('loans', input, 'foreign', 400, 'beta');
    await call('people', { name: 'Injected', ownerId: 'b' }, 'injected', 400);
    const payment = {
      paymentId: 'pay-1',
      accountId: account.id,
      effectiveDate: '2024-04-01',
      amountPaise: '400000',
      expectedVersion: 1,
      referenceNo: 'R1',
    };
    await call(pay, { ...payment, amountPaise: 400000 }, 'bad', 400);
    assert.equal(
      (await call(pay, { ...payment, amountPaise: '1300001' }, 'over', 409)).error.code,
      'OVERPAYMENT',
    );
    const [one, two] = await Promise.all([
      call(pay, payment, 'pay', 201),
      call(pay, payment, 'pay', 201),
    ]);
    assert.deepEqual(one, two);
    assert.equal(one.interestPaise, '300000');
    assert.equal(one.principalPaise, '100000');
    await app.close();
    app = start();
    assert.deepEqual(await call(pay, payment, 'pay', 201), one);
    assert.equal(
      (await call(pay, { ...payment, amountPaise: '5' }, 'pay', 409)).error.code,
      'IDEMPOTENCY_CONFLICT',
    );
    assert.equal(
      (await call(pay, { ...payment, expectedVersion: 2 }, 'other', 409)).error.code,
      'DUPLICATE_REFERENCE',
    );
    const next = { ...payment, expectedVersion: 2, referenceNo: undefined, amountPaise: '500000' };
    assert.equal((await call(pay, next, 'dup', 409)).error.code, 'DUPLICATE_EVENT');
    assert.equal((await call(path)).version, '2');
    assert.equal((await call('accounts/' + account.id)).currentBalancePaise, '1400000');
    assert.equal((await call('transactions/' + one.transactionId)).allocations.length, 2);
    const race = await Promise.all(
      ['x', 'y'].map((k) =>
        app.inject({
          method: 'POST',
          url: '/api/v1/' + pay,
          headers: { authorization: 'Bearer alpha', 'idempotency-key': k },
          payload: { ...next, paymentId: k },
        }),
      ),
    );
    assert.deepEqual(race.map((r) => r.statusCode).sort(), [201, 409]);
    assert.equal(race.find((r) => r.statusCode === 409)!.json().error.code, 'VERSION_CONFLICT');
    const report = await call('reports?personId=' + person.id + '&asOf=2024-05-01&limit=1&offset=1');
    assert.equal(report.items.length, 0);
    assert.equal(report.totals.LENT.totalDuePaise, '440000');
    assert.equal((await call('transactions?loanId=' + loan.id + '&limit=1')).total, 3);
    assert.equal((await call('transactions?loanId=' + loan.id, undefined, '', 200, 'beta')).total, 0);
    assert.equal((await call('people?search=Asha')).total, 1);
    assert.equal((await call('people/' + person.id)).name, 'Asha');
    const borrowed = await call(
      'loans',
      { ...input, direction: 'BORROWED', maturityDate: null },
      'borrowed',
      201,
    );
    const totals = (await call('reports?limit=1&asOf=2024-05-01&personId=' + person.id)).totals;
    assert.equal(totals.BORROWED.totalDuePaise, '1400000');
    assert.equal(totals.LENT.totalDuePaise, '440000');
    assert.equal((await call('reports?limit=1')).total, 3);
    assert.equal((await call('loans/' + borrowed.id)).maturityDate, null);
    assert.equal((await call('accounts/' + account.id)).currentBalancePaise, '2900000');
    const closed = await call(
      pay,
      { ...next, paymentId: 'final', amountPaise: '400000', expectedVersion: 3 },
      'close',
      201,
    );
    assert.equal(closed.status, 'SETTLED');
    assert.equal((await call(path)).totalDuePaise, '0');
  } finally {
    await app.close();
  }
}
