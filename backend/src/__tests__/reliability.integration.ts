import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import pg from 'pg';
import { registerLedger } from '../ledgerApi.ts';
import { developmentIdentity } from './devIdentity.ts';
import { databaseConfig } from '../db/pool.ts';
import { setTimeout as wait } from 'node:timers/promises';

export async function reliability(url: string, admin: pg.Client) {
  await admin.query("INSERT INTO users(id,email) VALUES ('c','c@example.test'),('d','d@example.test')");
  const [c, d] = ['c', 'd'].map((ownerId) => ({ ownerId, token: randomBytes(32).toString('hex') }));
  const auth = developmentIdentity({
    NODE_ENV: 'development',
    ENABLE_DEV_IDENTITIES: 'true',
    DEV_IDENTITIES: JSON.stringify([c, d]),
  })!;
  const app = Fastify();
  const pool = new pg.Pool({ ...databaseConfig(url), max: 3 });
  app.addHook('onClose', async () => pool.end());
  registerLedger(app, pool, auth);
  const request = (path: string, key = 'get', body?: object, identity = c) =>
    app.inject({
      url: '/api/v1/' + path,
      method: body ? 'POST' : 'GET',
      payload: body,
      headers: { authorization: 'Bearer ' + identity.token, 'idempotency-key': key, 'x-owner-id': 'd' },
    });
  async function get(path: string, identity = c) {
    const res = await request(path, 'get', undefined, identity);
    assert.equal(res.statusCode, 200, res.body);
    return res.json();
  }
  async function post(path: string, key: string, body: object, identity = c) {
    const res = await request(path, key, body, identity);
    assert.equal(res.statusCode, 201, res.body);
    return res.json();
  }
  try {
    const initial=await get('changes');
    assert.equal(initial.items.length,3);
    const since='changes?limit=1&cursor='+initial.nextCursor;
    const person = await post('people', 'p', { name: 'Alice' });
    const other = await post('people', 'p', { name: 'Bob' }, d);
    assert.notEqual(other.id, person.id);
    const first = await get(since);
    const head = await get('freshness');
    assert.equal(head.cursor, first.nextCursor);
    assert.equal((await get('people?snapshot=' + head.snapshot)).snapshot, head.snapshot);
    assert.equal(first.items[0].payload.name, 'Alice');
    assert.equal(first.items[0].revision, '4');
    assert.equal(
      (await request('changes?cursor=' + first.nextCursor, 'get', undefined, d)).statusCode,
      400,
    );
    assert.equal((await request('people/' + other.id)).statusCode, 404);
    const old = await post('people', 'old', { name: 'Old' });
    const stale = await request('people?offset=1&snapshot=' + head.snapshot);
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error.code, 'SNAPSHOT_CHANGED');
    const page = await get(since);
    assert.equal(page.nextCursor, first.nextCursor);
    assert.equal(page.hasMore, true);

    // One transaction has the lower revision but has not committed yet.
    await admin.query('BEGIN');
    await admin.query("UPDATE people SET name='Renamed' WHERE owner_id='c' AND id=$1", [old.id]);
    const pending = post('people', 'more', { name: 'Pending' });
    const visible = await get('changes?cursor=' + page.nextCursor);
    assert.deepEqual(
      visible.items.map((i: { revision: string }) => i.revision),
      ['5'],
    );
    await admin.query('COMMIT');
    const transient = await pending;
    await admin.query("UPDATE people SET deleted_at_utc=now() WHERE owner_id='c' AND id=$1", [old.id]);
    await admin.query("DELETE FROM people WHERE owner_id='c' AND id=$1", [old.id]);
    await admin.query("DELETE FROM people WHERE owner_id='c' AND id=$1", [transient.id]);
    const events = [];
    let cursor = page.nextCursor;
    for (let i = 0; i < 10; i++) {
      const next = await get('changes?limit=1&cursor=' + cursor);
      events.push(...next.items);
      cursor = next.nextCursor;
      if (!next.hasMore) break;
    }
    assert.deepEqual(
      events.map((e) => e.revision),
      ['5','6','7','8','9'],
    );
    assert.deepEqual(
      events.map((e) => e.payload?.name),
      ['Old', 'Renamed', 'Pending', undefined, undefined],
    );
    assert.deepEqual(
      events.slice(-2).map((e) => e.operation),
      ['delete', 'delete'],
    );
    assert.deepEqual(
      events.slice(-2).map((e) => e.entityId),
      [old.id, transient.id],
    );
    assert.equal((await get('changes?cursor=' + cursor)).nextCursor, cursor);
    assert.equal((await get('changes', d)).items.length, 4);

    await admin.query("UPDATE accounts SET opening_balance_paise=9007199254740993 WHERE owner_id='c' AND account_type='CASH'");
    const defaults=(await get('accounts')).items;
    assert.equal(defaults.length,3);
    const [cash,bank,upi]=['CASH','BANK','UPI'].map(type=>defaults.find((row:{accountType:string})=>row.accountType===type));
    const beforeLoan = (await get('changes')).nextCursor;
    const input = {
      direction: 'LENT',
      personId: person.id,
      accountId: cash.id,
      amountPaise: '100000',
      effectiveDate: '2024-01-01',
      monthlyRatePpm: '100000',
    };
    const loan = await post('loans', 'loan', input);
    const opening = await get('changes?limit=2&cursor=' + beforeLoan);
    assert.equal(opening.items[0].payload.agreed_principal_paise, '100000');
    assert.equal(opening.items[1].batchEnd, false);
    const tail = await get('changes?cursor=' + opening.nextCursor);
    assert.equal(tail.items.at(-1).batchEnd, true);
    assert.equal(tail.items[0].payload.idempotency_key, undefined);
    assert.equal(tail.items[1].payload.amount_paise, '100000');
    const pay = 'loans/' + loan.id + '/repayments';
    const body = {
      accountId: upi.id,
      amountPaise: '30000',
      effectiveDate: '2024-02-01',
      expectedVersion: 1,
      paymentId: 'payment',
    };
    const checkpoint = tail.nextCursor;
    await admin.query('BEGIN');
    await admin.query("SELECT FROM loans WHERE owner_id='c' AND id=$1 FOR UPDATE", [loan.id]);
    const timeout = await request(pay, 'retry', body);
    assert.equal(timeout.statusCode, 503);
    assert.equal(timeout.json().error.retryable, true);
    assert.ok(timeout.headers['retry-after']);
    await admin.query('ROLLBACK');
    assert.equal((await get('changes?cursor=' + checkpoint)).items.length, 0);

    // Terminate only our disposable database's blocked payment connection.
    await admin.query('BEGIN');
    await admin.query("SELECT FROM loans WHERE owner_id='c' AND id=$1 FOR UPDATE", [loan.id]);
    const dropped = request(pay, 'retry', body).then((response) => response);
    let terminated = false;
    for (let attempt = 0; attempt < 60 && !terminated; attempt++) {
      await admin.query('SELECT pg_stat_clear_snapshot()');
      const result = await admin.query(`SELECT pg_terminate_backend(pid) AS killed FROM pg_stat_activity
        WHERE datname=current_database() AND pg_backend_pid()=ANY(pg_blocking_pids(pid))
        AND query LIKE 'SELECT id FROM loans%FOR UPDATE%'`);
      terminated = result.rows[0]?.killed === true;
      if (!terminated) await wait(15);
    }
    await admin.query('ROLLBACK');
    assert.equal(terminated, true);
    assert.equal((await dropped).statusCode, 503);
    assert.equal((await get('changes?cursor=' + checkpoint)).items.length, 0);

    // Fail after allocations and the receipt were inserted, at actual COMMIT.
    await admin.query(`CREATE FUNCTION reject_commit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'simulated deferred failure'; END $$;
      CREATE CONSTRAINT TRIGGER fail_commit AFTER INSERT ON audit_events
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_commit()`);
    const rollback = await request(pay, 'retry', body);
    assert.equal(rollback.statusCode, 503);
    assert.ok(!rollback.body.includes('simulated'));
    await admin.query('DROP TRIGGER fail_commit ON audit_events');
    assert.equal((await get('loans/' + loan.id)).version, '1');
    assert.equal((await get('changes?cursor=' + checkpoint)).items.length, 0);
    assert.equal((await get('accounts/' + upi.id)).currentBalancePaise, '0');

    // Ignore a committed response as if the device disconnected. Retry concurrently.
    assert.equal((await request(pay, 'retry', body)).statusCode, 201);
    const retries = await Promise.all(Array.from({ length: 6 }, () => post(pay, 'retry', body)));
    assert.ok(retries.every((r) => r.transactionId === 'payment' && r.version === '2'));
    assert.equal((await get('transactions?loanId=' + loan.id)).total, 2);
    assert.equal((await get('changes?cursor=' + checkpoint)).items.length, 4);
    assert.equal((await request(pay, 'retry', { ...body, amountPaise: '100' })).statusCode, 409);
    const borrowed = await post('loans', 'borrow', {
      ...input,
      direction: 'BORROWED',
      accountId: bank.id,
    });
    await post('loans/' + borrowed.id + '/repayments', 'pay-b', {
      ...body,
      paymentId: 'bp',
      amountPaise: '15000',
    });
    const report = await get('reports/accounts');
    assert.equal(report.reconciled, true);
    assert.equal(report.totals.interestReceivedPaise, '10000');
    assert.equal(report.totals.interestPaidPaise, '10000');
    assert.equal(report.totals.currentBalancePaise, '9007199254755993');
    for (const [account, balance] of [
      [cash, '9007199254640993'],
      [bank, '100000'],
      [upi, '15000'],
    ]) {
      assert.equal((await get('accounts/' + account.id)).currentBalancePaise, balance);
      assert.equal(
        report.accounts.find((a: { accountId: string }) => a.accountId === account.id).differencePaise,
        '0',
      );
    }
    assert.equal((await get('reports/accounts', d)).accounts.length, 3);
    assert.equal((await get('transactions', d)).total, 0);
    assert.equal((await get('changes', d)).items.length, 4);
  } finally {
    await admin.query('ROLLBACK');
    await app.close();
  }
}
