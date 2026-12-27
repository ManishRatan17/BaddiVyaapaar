import { MIGRATIONS } from './schema.ts';
import type { SqlExecutor } from './types.ts';

/**
 * Enable strict foreign keys and apply any unapplied schema migrations atomically.
 * Safe to call on every app startup.
 */
export async function runMigrations(db: SqlExecutor): Promise<number[]> {
  await db.exec('PRAGMA foreign_keys = ON;');
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      applied_at_utc TEXT NOT NULL
    );
  `);

  const appliedRows = await db.all<{ version: number }>(
    'SELECT version FROM schema_migrations ORDER BY version ASC;'
  );
  const appliedVersions = new Set(appliedRows.map((row) => Number(row.version)));
  const newlyApplied: number[] = [];

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) continue;

    await db.withTransaction(async (tx) => {
      await tx.exec(migration.sql);
      await tx.run(
        'INSERT INTO schema_migrations (version, name, applied_at_utc) VALUES (?, ?, ?);',
        [migration.version, migration.name, new Date().toISOString()]
      );
    });
    newlyApplied.push(migration.version);
  }

  return newlyApplied;
}
