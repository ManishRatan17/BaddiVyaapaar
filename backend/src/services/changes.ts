import type { PoolClient } from 'pg';
import { z } from 'zod';
import { LedgerError } from './interest.ts';

export async function freshness(db: PoolClient, owner: string, businessDate: string) {
  const head = (
    await db.query(
      `SELECT revision,cursor_id FROM ledger_changes
    WHERE owner_id=$1 ORDER BY revision DESC LIMIT 1`,
      [owner],
    )
  ).rows[0];
  const cursor = head?.cursor_id ?? null;
  return {
    cursor,
    revision: head?.revision ?? '0',
    businessDate,
    snapshot: businessDate + '.' + (cursor ?? 'empty'),
  };
}

const query = z
  .object({
    cursor: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();

export async function changes(db: PoolClient, owner: string, raw: unknown, today: string) {
  const { cursor, limit } = query.parse(raw);
  let after = '0';
  if (cursor) {
    const found = await db.query(
      'SELECT revision FROM ledger_changes WHERE owner_id=$1 AND cursor_id=$2',
      [owner, cursor],
    );
    if (!found.rowCount) throw new LedgerError('INVALID_CURSOR', 400);
    after = found.rows[0].revision;
  }
  const { rows } = await db.query(
    `SELECT revision,cursor_id,batch_id::text,resource,entity_id,payload
    FROM ledger_changes WHERE owner_id=$1 AND revision>$2
    ORDER BY revision LIMIT $3`,
    [owner, after, limit + 1],
  );
  const items = rows.slice(0, limit).map((r, i) => ({
    revision: r.revision,
    resource: r.resource,
    entityId: r.entity_id,
    operation: r.payload === null ? 'delete' : 'upsert',
    payload: r.payload,
    batchEnd: r.batch_id !== rows[i + 1]?.batch_id,
  }));
  return {
    items,
    nextCursor: rows[items.length - 1]?.cursor_id ?? cursor ?? null,
    hasMore: rows.length > limit,
    businessDate: today,
  };
}
