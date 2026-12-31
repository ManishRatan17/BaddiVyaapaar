import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import pg from 'pg';
import { SignJWT, decodeJwt } from 'jose';
import { registerAuth } from '../auth.ts';
import { registerLedger } from '../ledgerApi.ts';

export async function testAuth(url: string) {
  const key = randomBytes(32);
  const make = () => {
    const app = Fastify();
    const pool = new pg.Pool({ connectionString: url });
    app.addHook('onClose', () => pool.end());
    registerLedger(app, pool, registerAuth(app, pool, key));
    return app;
  };
  let app = make();
  const credentials = { email: 'Alice@EXAMPLE.test', password: randomBytes(16).toString('hex') };
  const post = async (route: string, payload: object, status = 200) => {
    const res = await app.inject({ url: '/api/v1/auth/' + route, method: 'POST', payload });
    assert.equal(res.statusCode, status, route + ' ' + res.statusCode);
    return status === 204 ? null : res.json();
  };
  const people = async (token: string, status: number) => {
    const r = await app.inject({
      url: '/api/v1/people',
      headers: { authorization: 'Bearer ' + token },
    });
    assert.equal(r.statusCode, status);
    return r.json();
  };
  try {
    const a = await post('register', credentials, 201);
    assert.equal(a.user.email, 'alice@example.test');
    await post('register', { ...credentials, email: a.user.email }, 409);
    await post('login', { ...credentials, password: 'incorrect-password' }, 401);
    const b = await post('register', { ...credentials, email: 'other@example.test' }, 201);
    const headers = { authorization: 'Bearer ' + a.accessToken, 'idempotency-key': 'private' };
    assert.equal(
      (
        await app.inject({
          url: '/api/v1/people',
          method: 'POST',
          headers,
          payload: { name: 'Private' },
        })
      ).statusCode,
      201,
    );
    assert.equal((await people(b.accessToken, 200)).total, 0);
    async function ledger(
      path: string,
      payload?: object,
      key = 'read',
      token = a.accessToken,
      status = payload ? 201 : 200,
    ) {
      const res = await app.inject({
        url: '/api/v1/' + path,
        method: payload ? 'POST' : 'GET',
        payload,
        headers: { authorization: 'Bearer ' + token, 'idempotency-key': key },
      });
      assert.equal(res.statusCode, status, res.body);
      return res.json();
    }
    const personId = (await people(a.accessToken, 200)).items[0].id;
    const input = {
      personId,
      direction: 'LENT',
      paymentMethod: 'CHEQUE',
      amountPaise: '1000000',
      monthlyRatePpm: '100000',
      effectiveDate: '2024-01-01',
    };
    const foreign = await ledger('accounts', undefined, 'read', b.accessToken);
    assert.equal(foreign.total, 3);
    await ledger(
      'loans',
      { ...input, accountId: foreign.items[0].id },
      'foreign',
      a.accessToken,
      400,
    );
    await ledger('loans', { ...input, paymentMethod: 'OTHER' }, 'invalid', a.accessToken, 400);
    const loan = await ledger('loans', input, 'loan');
    const preview = 'loans/' + loan.id + '/repayments/preview';
    const quote = { amountPaise: '150000', effectiveDate: '2024-02-01', expectedVersion: 1 };
    const split = await ledger(preview, quote, 'preview', a.accessToken, 200);
    assert.equal(split.interestPaise, '100000');
    assert.equal(split.principalPaise, '50000');
    await ledger(preview, quote, 'preview', b.accessToken, 404);
    await ledger(preview, { ...quote, amountPaise: '1100001' }, 'over', a.accessToken, 409);
    assert.equal((await ledger('transactions')).total, 1);
    const repay = (paymentMethod: string, amountPaise: string, expectedVersion: number) =>
      ledger(
        'loans/' + loan.id + '/repayments',
        {
          paymentMethod,
          amountPaise,
          expectedVersion,
          effectiveDate: '2024-02-01',
          paymentId: paymentMethod,
        },
        paymentMethod,
      );
    const [first, retry] = await Promise.all([
      repay('CHEQUE', '150000', 1),
      repay('CHEQUE', '150000', 1),
    ]);
    assert.equal(first.transactionId, retry.transactionId);
    await repay('BANK', '10000', 2);
    await repay('CASH', '20000', 3);
    await repay('UPI', '30000', 4);
    assert.equal((await ledger('transactions')).total, 5);
    for (const method of ['CHEQUE', 'BANK', 'CASH', 'UPI']) {
      assert.equal(
        (await ledger('transactions?paymentMethod=' + method)).total,
        method === 'CHEQUE' ? 2 : 1,
      );
    }
    const amounts = (token: string) =>
      ledger('reports/accounts', undefined, 'read', token).then((r) =>
        r.balances.map((row: { currentBalancePaise: string }) => row.currentBalancePaise),
      );
    assert.deepEqual(await amounts(a.accessToken), ['20000', '-840000', '30000']);
    assert.deepEqual(await amounts(b.accessToken), ['0', '0', '0']);
    await ledger(preview, quote, 'preview', a.accessToken, 409);
    const snapshot = (await ledger('freshness')).snapshot;
    const view = await ledger('portfolio?snapshot=' + snapshot);
    assert.equal(view.positions[loan.id].principalOutstandingPaise, '890000');
    assert.equal(view.reports.ALL.interestCollectedPaise, '100000');
    assert.equal(view.months['2024-02'].lentIntReceivedPaise, '100000');
    assert.equal(view.kpis.totalReceivablePrincipalPaise, '890000');
    const rate = { effectiveFrom: '2024-03-01', ratePeriod: 'ANNUAL', ratePpm: '100000' };
    await ledger(
      'loans/' + loan.id + '/rate-periods',
      { ...rate, expectedVersion: 1 },
      'stale',
      a.accessToken,
      409,
    );
    await ledger('loans/' + loan.id + '/rate-periods', { ...rate, expectedVersion: 5 }, 'rate');
    await ledger('portfolio?snapshot=' + snapshot, undefined, 'read', a.accessToken, 409);
    const annual = await ledger(
      'loans',
      { ...input, monthlyRatePpm: undefined, ratePpm: '100000', ratePeriod: 'ANNUAL' },
      'annual',
    );
    assert.equal((await ledger('loans/' + annual.id + '?asOf=2025-01-01')).interestPaise, '100000');
    await people('invalid', 401);
    await people(a.accessToken + 'x', 401);
    const expired = await new SignJWT(decodeJwt(a.accessToken))
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setExpirationTime(1)
      .sign(key);
    await people(expired, 401);
    await app.close();
    app = make();
    const rotated = await post('refresh', { refreshToken: a.refreshToken });
    assert.notEqual(rotated.refreshToken, a.refreshToken);
    assert.equal((await people(rotated.accessToken, 200)).total, 1);
    await post('refresh', { refreshToken: a.refreshToken }, 401);
    await people(rotated.accessToken, 401);
    await post('refresh', { refreshToken: rotated.refreshToken }, 401);
    const login = await post('login', credentials);
    await post('logout', { refreshToken: login.refreshToken }, 204);
    await people(login.accessToken, 401);
    await post('refresh', { refreshToken: login.refreshToken }, 401);
    const race = await Promise.all(
      [1, 2].map(() =>
        app.inject({
          method: 'POST',
          url: '/api/v1/auth/refresh',
          payload: { refreshToken: b.refreshToken },
        }),
      ),
    );
    assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 401]);
    await people(race.find((r) => r.statusCode === 200)!.json().accessToken, 401);
    let status = 0;
    for (let i = 0; i < 22; i++)
      status = (await app.inject({ url: '/api/v1/auth/login', method: 'POST', payload: {} }))
        .statusCode;
    assert.equal(status, 429);
  } finally {
    await app.close();
  }
}
