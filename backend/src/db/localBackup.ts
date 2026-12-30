import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, renameSync } from 'node:fs';
import pg from 'pg';
const url = new URL(process.env.MIGRATION_DATABASE_URL ?? '');
if (url.hostname !== 'localhost' || url.pathname !== '/baddi_dev' || url.search)
  throw Error('Local baddi_dev only');
const name = 'restore_' + randomUUID().replaceAll('-', '');
const admin = new pg.Client({ connectionString: url.href });
const file = '.local/' + name + '.dump';
mkdirSync('.local', { recursive: true });
function docker(args: string[], input: number | 'ignore', output: number | 'ignore') {
  const result = spawnSync('docker', ['exec', '-i', 'baddi-postgres', ...args], {
    stdio: [input, output, 'inherit'],
  });
  if (result.status !== 0) throw Error('Backup verification failed');
}
await admin.connect();
try {
  const fd = openSync(file + '.tmp', 'wx', 0o600);
  try {
    docker(['pg_dump', '-U', url.username, '-Fc', 'baddi_dev'], 'ignore', fd);
  } finally {
    closeSync(fd);
  }
  await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0');
  try {
    const backup = openSync(file + '.tmp', 'r');
    try {
      docker(['pg_restore', '-U', url.username, '-d', name, '--exit-on-error'], backup, 'ignore');
    } finally {
      closeSync(backup);
    }
    url.pathname = '/' + name;
    const db = new pg.Client({ connectionString: url.href });
    await db.connect();
    try {
      const sql = `SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM loans) loans,
        (SELECT count(*) FROM transactions) events,(SELECT sum(total_amount_paise) FROM transactions) total,
        (SELECT count(*) FROM ledger_changes) changes`;
      if (JSON.stringify((await db.query(sql)).rows) !== JSON.stringify((await admin.query(sql)).rows))
        throw Error('Totals differ or database changed during backup');
    } finally {
      await db.end();
    }
    renameSync(file + '.tmp', file);
    console.log('Restored and verified', file);
  } finally {
    await admin.query('DROP DATABASE ' + name);
  }
} finally {
  await admin.end();
}
