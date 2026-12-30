import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import pg from 'pg';
import { exerciseApi } from './ledger.integration.ts';
import { reliability } from './reliability.integration.ts';
import { testAuth } from './auth.integration.ts';

const sql = (file: string) => readFileSync(new URL('../db/' + file, import.meta.url), 'utf8');
const connectionString = process.env.DATABASE_URL;

// Explicit opt-in: requires a local test administrator with CREATEDB and CREATEROLE.
for (const mode of ['fresh', 'upgrade']) {
  test('PostgreSQL ledger ' + mode, { skip: process.env.TEST_MIGRATIONS !== '1' }, async () => {
    assert.ok(connectionString);
    const url = new URL(connectionString);
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
    assert.equal(url.search, '', 'Use a local test URL without connection overrides');
    const name = 'ledger_test_' + randomUUID().replaceAll('-', '');
    const admin = new pg.Client({ connectionString });
    await admin.connect();
    try {
      await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0');
      let createdRole = false;
      try {
        url.pathname = '/' + name;
        const db = new pg.Client({ connectionString: url.href });
        await db.connect();
        try {
          assert.equal((await db.query('SELECT current_database() AS db')).rows[0].db, name);
          await verify(db, mode, name);
          const feed = sql('migrations/005_change_feed.sql');
          await db.query(feed);
          const baseline = await db.query('SELECT count(*) FROM ledger_changes');
          await db.query(feed);
          assert.deepEqual((await db.query('SELECT count(*) FROM ledger_changes')).rows, baseline.rows);
          await db.query('CREATE ROLE ' + name + ' NOLOGIN');
          createdRole = true;
          await db.query(`
            GRANT SELECT (id,deleted_at_utc) ON users TO ${name};
            GRANT SELECT ON v_active_transactions,v_account_balances,ledger_changes TO ${name};
            GRANT SELECT,INSERT ON people,accounts,loans,loan_rate_periods,transactions,
              transaction_allocations,audit_events TO ${name};
            GRANT UPDATE(version) ON people,accounts TO ${name};
            GRANT UPDATE(version,status,updated_at_utc) ON loans TO ${name};
          `);
          await db.query(sql('migrations/006_auth.sql'));
          await db.query(sql('migrations/006_auth.sql'));
          await db.query(`INSERT INTO accounts(owner_id,id,name,account_type,opening_balance_paise)
            VALUES ('a','legacy-bank','Bank','BANK',2000000),('b','bank-1','Bank A','BANK',12000),
                   ('b','bank-2','Bank B','BANK',3000)`);
          const defaults=sql('migrations/007_payment_accounts.sql');
          await db.query(defaults);
          await db.query(defaults);
          assert.deepEqual((await db.query('SELECT owner_id,count(*) FROM accounts WHERE payment_default GROUP BY owner_id ORDER BY owner_id')).rows,
            [{owner_id:'a',count:'3'},{owner_id:'b',count:'3'}]);
          await db.query(sql('runtime.sql').replaceAll('ledger_runtime',name));
          url.searchParams.set('options', '-c role=' + name);
          await exerciseApi(url.href);
          await reliability(url.href, db);
          await testAuth(url.href);
        } finally {
          await db.end();
        }
      } finally {
        await admin.query('DROP DATABASE ' + name);
        if (createdRole) await admin.query('DROP ROLE ' + name);
      }
    } finally {
      await admin.end();
    }
  });
}

async function verify(db: pg.Client, mode: string, role: string) {
  const upgrade = mode === 'upgrade';
  const schema = sql('schema.sql');
  const migration = sql('migrations/002_hardened_ledger_schema.sql');
  if (upgrade) {
    const original = execFileSync(
      'git',
      ['show', 'adec8e103ff1c07bb2d17253e2c673fb48bb849f:backend/src/db/schema.sql'],
      { encoding: 'utf8' },
    );
    await db.query(original);
  } else {
    await db.query(schema);
  }
  await db.query(`
    INSERT INTO users(id,email) VALUES ('a','a@example.test'),('b','b@example.test');
    INSERT INTO people(owner_id,id,name,updated_at_utc)
      SELECT id,'p',id,now() FROM users;
    INSERT INTO loans(owner_id,id,person_id,direction,agreed_principal_paise,
      interest_method,day_count_convention,start_date,updated_at_utc)
      SELECT id,'l','p','LENT',1100000,'REDUCING_SIMPLE','ACTUAL_365',current_date,now() FROM users;
    INSERT INTO loan_rate_periods(owner_id,id,loan_id,effective_from,rate_ppm,rate_period,created_at_utc)
      SELECT id,'initial','l',current_date,0,'MONTHLY',now() FROM users;
    INSERT INTO transactions(owner_id,id,idempotency_key,event_type,effective_date,recorded_at_utc
      ${upgrade ? '' : ',total_amount_paise'})
      SELECT id,'t','key','DISBURSEMENT',current_date,now() ${upgrade ? '' : ',1100000'} FROM users;
    INSERT INTO transaction_allocations(owner_id,id,transaction_id,loan_id,component,amount_paise)
      SELECT id,'split','t','l','PRINCIPAL',1100000 FROM users;
  `);
  if (upgrade) {
    // Historical v1 fixture only. The API has no reversal write path.
    await db.query(`
      INSERT INTO transactions(owner_id,id,idempotency_key,event_type,effective_date,recorded_at_utc,reverses_event_id)
        VALUES ('a','old-payment','old','REPAYMENT',current_date,now(),null),
               ('a','old-reversal','undo','REVERSAL',current_date,now(),'old-payment');
      INSERT INTO transaction_allocations(owner_id,id,transaction_id,loan_id,component,amount_paise)
        VALUES ('a','old-split','old-payment','l','PRINCIPAL',10000);
    `);
    for (let pass = 0; pass < 2; pass++) {
      await db.query(migration);
      await db.query(sql('migrations/003_owner_scoped_views.sql'));
      await db.query(sql('migrations/004_calendar_month_interest.sql'));
    }
  } else {
    await db.query(schema);
  }
  if (upgrade) {
    assert.deepEqual(
      (await db.query("SELECT total_amount_paise FROM transactions WHERE id LIKE 'old-%' ORDER BY id"))
        .rows,
      [{ total_amount_paise: '10000' }, { total_amount_paise: '0' }],
    );
    assert.equal(
      (await db.query("SELECT principal_repaid_paise FROM v_loan_cash_summary WHERE owner_id='a'"))
        .rows[0].principal_repaid_paise,
      '0',
    );
  }
  assert.deepEqual((await db.query("SELECT total_amount_paise FROM transactions WHERE id='t'")).rows, [
    { total_amount_paise: '1100000' },
    { total_amount_paise: '1100000' },
  ]);
  await assert.rejects(db.query("DELETE FROM users WHERE id='a'"), { code: '23503' });
  await assert.rejects(db.query('UPDATE loans SET maturity_date=start_date-1'), { code: '23514' });
  await assert.rejects(
    db.query("UPDATE transactions SET total_amount_paise=1 WHERE id='t'"),
    /Allocation mismatch/,
  );
  if (upgrade)
    await assert.rejects(
      db.query("UPDATE transactions SET total_amount_paise=1 WHERE id='old-reversal'"),
      { code: '23514' },
    );
  assert.equal(
    (await db.query('SELECT count(*) FROM transactions WHERE total_amount_paise=1100000')).rows[0].count,
    '2',
  );
  await assert.rejects(
    db.query(`INSERT INTO transactions
    (owner_id,id,idempotency_key,event_type,effective_date,recorded_at_utc)
    VALUES ('a','different','key','REPAYMENT',current_date,now())`),
    { code: '23505' },
  );
  await db.query(`INSERT INTO accounts(owner_id,id,name,account_type)
    SELECT id,'cash','Cash','CASH' FROM users`);
  // Roll back even the temporary role so no cluster-wide objects survive the test.
  await db.query('BEGIN');
  try {
    await db.query(`CREATE ROLE ${role} NOLOGIN;
      GRANT SELECT ON people, loans, accounts, transactions, transaction_allocations,
        v_active_transactions, v_loan_cash_summary, v_monthly_cash_flow, v_account_balances TO ${role};
      GRANT INSERT ON accounts TO ${role};
      SET LOCAL ROLE ${role};
      SELECT set_config('app.current_owner_id','a',true)`);
    for (const relation of [
      'people',
      'loans',
      'accounts',
      'transactions',
      'transaction_allocations',
      'v_active_transactions',
      'v_loan_cash_summary',
      'v_monthly_cash_flow',
      'v_account_balances',
    ]) {
      const result = await db.query('SELECT DISTINCT owner_id FROM ' + relation);
      assert.deepEqual(result.rows, [{ owner_id: 'a' }], relation);
    }
    const summary = await db.query('SELECT principal_disbursed_paise FROM v_loan_cash_summary');
    assert.deepEqual(summary.rows, [{ principal_disbursed_paise: '1100000' }]);
    await assert.rejects(
      db.query(`INSERT INTO accounts(owner_id,id,name,account_type)
      VALUES ('b','other','Other','BANK')`),
      { code: '42501' },
    );
  } finally {
    await db.query('ROLLBACK');
  }
}
