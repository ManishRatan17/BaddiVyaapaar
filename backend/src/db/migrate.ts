import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const admin = process.env.MIGRATION_DATABASE_URL;
const runtime = process.env.DATABASE_URL;
if (!admin || !runtime) throw Error('Supply migration and application URLs');
const a = new URL(admin),
  r = new URL(runtime);
if (
  a.host !== r.host ||
  a.pathname !== r.pathname ||
  a.username === r.username ||
  !/^[a-z_][a-z0-9_]*$/.test(r.username)
)
  throw Error('Check target and role names');
const role = r.username;
const db = new pg.Client({ connectionString: admin });
await db.connect();
try {
  await db.query("BEGIN; SET LOCAL lock_timeout='5s'; SELECT pg_advisory_xact_lock(740506)");
  if (
    (await db.query('SELECT rolsuper OR rolbypassrls AS unsafe FROM pg_roles WHERE rolname=$1', [role]))
      .rows[0]?.unsafe !== false
  )
    throw Error('Provision a restricted runtime role first');
  await db.query(
    'CREATE TABLE IF NOT EXISTS public.schema_migrations(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())',
  );
  const fresh = !(await db.query("SELECT to_regclass('public.users') AS tbl")).rows[0].tbl;
  if (
    !fresh &&
    !(
      await db.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='loans' AND column_name='calendar_month_proration'",
      )
    ).rowCount
  )
    throw Error('Upgrade legacy databases through 004 before adopting this runner');
  for (const file of ['schema.sql', 'migrations/005_change_feed.sql', 'migrations/006_auth.sql','migrations/007_payment_accounts.sql']) {
    const sql = readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const prior = (await db.query('SELECT checksum FROM schema_migrations WHERE name=$1', [file]))
      .rows[0];
    if (prior) {
      if (prior.checksum !== checksum) throw Error('Changed migration ' + file);
      continue;
    }
    if (file === 'schema.sql' && !fresh) continue;
    await db.query(sql.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, ''));
    await db.query('INSERT INTO schema_migrations(name,checksum) VALUES ($1,$2)', [file, checksum]);
    console.log('Applied', file);
  }
  const grants = readFileSync(new URL('runtime.sql', import.meta.url), 'utf8');
  await db.query(grants.replaceAll('ledger_runtime', role));
  await db.query('COMMIT');
} finally {
  await db.end();
}
