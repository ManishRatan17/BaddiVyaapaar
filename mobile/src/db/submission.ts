import type { SqlExecutor } from './types.ts';
import { ApiError, type LedgerApiClient } from '../api/ledgerApiClient.ts';
import { makeId } from '../utils/id.ts';

type Intent = { kind: string; id: string; payload: string };
const clear = (db: SqlExecutor, id: string) =>
  db.run('DELETE FROM pending_submission WHERE id=?', [id]);

// Never send on reconnect. Look up committed receipts without creating a new event.
export async function reconcileSubmissions(db: SqlExecutor, client: LedgerApiClient) {
  const pending = await db.all<Intent>('SELECT * FROM pending_submission');
  const confirmed: string[] = [];
  for (const item of pending) {
    if ((await client.submission(item.id)).result) {
      await clear(db, item.id);
      confirmed.push(item.kind);
    }
  }
  return confirmed;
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
