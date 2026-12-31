import type { SqlExecutor } from './types.ts';
import { ApiError, type LedgerApiClient } from '../api/ledgerApiClient.ts';
import { makeId } from '../utils/id.ts';

type Intent = { kind: string; id: string; payload: string };
const clear = (db: SqlExecutor, id: string) =>
  db.run('DELETE FROM pending_submission WHERE id=?', [id]);

// Never send on reconnect. Look up committed receipts without creating a new event.
// REM-04: Split lookup from deletion so callers only clear recovery markers AFTER
// the refreshed ledger is persisted and visible to the user.
export async function findConfirmedSubmissions(
  db: SqlExecutor,
  client: LedgerApiClient,
): Promise<{ ids: string[]; kinds: string[] }> {
  const pending = await db.all<Intent>('SELECT * FROM pending_submission');
  const ids: string[] = [];
  const kinds: string[] = [];
  for (const item of pending) {
    if ((await client.submission(item.id)).result) {
      ids.push(item.id);
      kinds.push(item.kind);
    }
  }
  return { ids, kinds };
}

export async function clearConfirmedSubmissions(
  db: SqlExecutor,
  ids: readonly string[],
): Promise<void> {
  for (const id of ids) {
    await clear(db, id);
  }
}

export async function reconcileSubmissions(db: SqlExecutor, client: LedgerApiClient) {
  const { ids, kinds } = await findConfirmedSubmissions(db, client);
  await clearConfirmedSubmissions(db, ids);
  return kinds;
}

export async function submitOnce<T>(
  db: SqlExecutor,
  kind: string,
  body: object,
  post: (key: string) => Promise<T>,
) {
  const payload = JSON.stringify(body);
  await db.run(
    'INSERT INTO pending_submission(kind,id,payload) VALUES(?,?,?) ON CONFLICT(kind,payload) DO NOTHING',
    [kind, makeId('idem'), payload],
  );
  const item = await db.get<Intent>('SELECT * FROM pending_submission WHERE kind=? AND payload=?', [
    kind,
    payload,
  ]);
  if (!item || item.payload !== payload)
    throw Error(
      'An earlier request needs confirmation. Refresh and review your transactions before retrying.',
    );
  let result: T;
  try {
    result = await post(item.id);
  } catch (err) {
    if (
      err instanceof ApiError &&
      [400, 404, 409, 422].includes(err.status) &&
      err.code !== 'IDEMPOTENCY_CONFLICT'
    ) {
      await clear(db, item.id);
      throw err;
    }
    throw err;
  }
  await clear(db, item.id);
  return result;
}
