import * as SQLite from 'expo-sqlite';

import type { SqlExecutor, SqlValue } from './types';

function normalizeParams(params?: readonly SqlValue[]): (string | number | null)[] {
  return (params ?? []).map((v) => (typeof v === 'bigint' ? v.toString() : v));
}

/**
 * Adapter wrapping `expo-sqlite` behind our `SqlExecutor` interface.
 * Uses local persistent file `baddiyaapaar_ledger.db`.
 * Note: For SQLCipher encryption at rest, swap the native build driver to
 * `@op-engineering/op-sqlite` (with SQLCipher enabled) in the Expo Dev Build phase.
 */
export async function openExpoSqliteExecutor(
  dbName = 'baddiyaapaar_ledger.db'
): Promise<SqlExecutor> {
  const db = await SQLite.openDatabaseAsync(dbName);

  const executor: SqlExecutor = {
    async exec(sql) {
      await db.execAsync(sql);
    },
    async run(sql, params) {
      await db.runAsync(sql, normalizeParams(params));
    },
    async all<T>(sql: string, params?: readonly SqlValue[]) {
      return (await db.getAllAsync<T>(sql, normalizeParams(params))) ?? [];
    },
    async get<T>(sql: string, params?: readonly SqlValue[]) {
      const row = await db.getFirstAsync<T>(sql, normalizeParams(params));
      return row ?? null;
    },
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>) {
      let result!: T;
      await db.withTransactionAsync(async () => {
        result = await fn(executor);
      });
      return result;
    },
  };

  return executor;
}
