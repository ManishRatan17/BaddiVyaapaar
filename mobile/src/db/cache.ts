import type { CloudSnapshot, ServerAccountReconciliationResponse } from '../api/ledgerApiClient.ts';
import type { SqlExecutor } from './types.ts';

export const CLOUD_SNAPSHOT_CHECKPOINT_KEY = 'cloud_snapshot';
export const CACHE_OWNER_CHECKPOINT_KEY = 'cache_owner';
export const DEFAULT_CACHE_STALE_MS = 5 * 60 * 1000;

/**
 * Atomically clear all cached read-model records (used on logout or account switch).
 * Legacy `sync_outbox` rows are preserved untouched and never silently deleted.
 */
export async function clearReadCacheAtomically(db: SqlExecutor): Promise<void> {
  const now = new Date().toISOString();
  await db.withTransaction(async (tx) => {
    await tx.run('DELETE FROM portfolio_snapshot');
    await tx.run('DELETE FROM balance_snapshot');
    await tx.run('DELETE FROM transaction_allocations;');
    await tx.run('DELETE FROM transactions WHERE reverses_event_id IS NOT NULL;');
    await tx.run('DELETE FROM transactions;');
    await tx.run('DELETE FROM loan_rate_periods;');
    await tx.run('DELETE FROM loans;');
    await tx.run('DELETE FROM accounts;');
    await tx.run('DELETE FROM people;');
    await tx.run('DELETE FROM sync_checkpoints WHERE device_id IN (?, ?);', [
      CLOUD_SNAPSHOT_CHECKPOINT_KEY,
      CACHE_OWNER_CHECKPOINT_KEY,
    ]);
    await tx.run(
      `INSERT INTO sync_checkpoints (device_id, last_pulled_at_utc, last_server_cursor, updated_at_utc)
       VALUES (?, NULL, 0, ?);`,
      [CLOUD_SNAPSHOT_CHECKPOINT_KEY, now],
    );
  });
}

/**
 * Bind the SQLite read cache to a specific signed-in owner ID.
 * If a different owner previously used this device, clears the previous user's cached
 * financial records atomically so cross-account data can never leak.
 */
export async function ensureCacheOwner(
  db: SqlExecutor,
  ownerId: string,
): Promise<{ clearedPrevious: boolean }> {
  const normalized = ownerId.trim();
  if (!normalized) throw new Error('Owner ID is required to bind cache.');

  const existing = await db.get<{ last_pulled_at_utc: string | null }>(
    'SELECT last_pulled_at_utc FROM sync_checkpoints WHERE device_id = ?;',
    [CACHE_OWNER_CHECKPOINT_KEY],
  );
  const previousOwner = existing?.last_pulled_at_utc ?? null;

  let clearedPrevious = false;
  if (previousOwner && previousOwner !== normalized) {
    const pending = await db.get<{ n: number }>('SELECT count(*) AS n FROM pending_submission');
    if (pending?.n)
      throw Error(
        'Unconfirmed submissions belong to a different user. Use the original user database.',
      );
    await clearReadCacheAtomically(db);
    clearedPrevious = true;
  }

  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO sync_checkpoints (device_id, last_pulled_at_utc, last_server_cursor, updated_at_utc)
     VALUES (?, ?, 0, ?)
     ON CONFLICT(device_id) DO UPDATE SET
       last_pulled_at_utc = excluded.last_pulled_at_utc,
       updated_at_utc = excluded.updated_at_utc;`,
    [CACHE_OWNER_CHECKPOINT_KEY, normalized, now],
  );

  return { clearedPrevious };
}

export interface CacheMetadata {
  lastSyncedAtUtc: string | null;
  legacyPendingCount: number;
}

/**
 * Determine whether the read-only local SQLite cache should be flagged as stale.
 */
export function isCacheStale(
  lastSyncedAtUtc: string | null,
  nowMs: number = Date.now(),
  maxAgeMs: number = DEFAULT_CACHE_STALE_MS,
): boolean {
  if (!lastSyncedAtUtc) return true;
  const parsed = Date.parse(lastSyncedAtUtc);
  if (Number.isNaN(parsed)) return true;
  return nowMs - parsed > maxAgeMs;
}

/**
 * Read cache freshness and count any legacy queued outbox items without modifying them.
 */
export async function getCacheMetadata(db: SqlExecutor): Promise<CacheMetadata> {
  const checkpoint = await db.get<{ last_pulled_at_utc: string | null }>(
    'SELECT last_pulled_at_utc FROM sync_checkpoints WHERE device_id = ?;',
    [CLOUD_SNAPSHOT_CHECKPOINT_KEY],
  );
  const pending = await db.get<{ cnt: number }>(
    "SELECT COUNT(*) AS cnt FROM sync_outbox WHERE status IN ('PENDING', 'FAILED');",
  );
  return {
    lastSyncedAtUtc: checkpoint?.last_pulled_at_utc ?? null,
    legacyPendingCount: Number(pending?.cnt ?? 0),
  };
}

/**
 * Atomically replace the read-only local SQLite cache with an authoritative server snapshot.
 *
 * Guarantees:
 * - Single SQLite transaction (all-or-nothing; a crash/error leaves the previous cache intact).
 * - Child-to-parent delete order respects foreign keys.
 * - Legacy `sync_outbox` rows are NEVER deleted or modified.
 */
export async function replaceReadCacheAtomically(
  db: SqlExecutor,
  snapshot: CloudSnapshot,
  report?: ServerAccountReconciliationResponse,
  portfolio?: { snapshot: string; base?: string },
  delta = false,
): Promise<void> {
  const syncedAt = snapshot.syncedAtUtc;

  await db.withTransaction(async (tx) => {
    if (portfolio?.base) {
      const cached = await tx.get<{ data: string }>(
        'SELECT data FROM portfolio_snapshot WHERE id=1',
      );
      const prior = cached && JSON.parse(cached.data);
      if (!delta || prior?.snapshot !== portfolio.base) throw Error('Stale cache checkpoint');
      const patch = portfolio as typeof portfolio & {
        people: Record<string, unknown>;
        positions: Record<string, unknown>;
        activity: Record<string, Record<string, unknown>>;
      };
      const activity = Object.fromEntries(
        Object.entries(patch.activity).map(([month, items]) => [
          month,
          { ...prior.activity[month], ...items },
        ]),
      );
      const { base, ...merged } = {
        ...patch,
        activity,
        positions: { ...prior.positions, ...patch.positions },
        people: { ...prior.people, ...patch.people },
      };
      portfolio = merged;
    }
    if (delta && !portfolio) throw Error('Missing server portfolio');
    if (!delta) {
      // Delete cached read-model rows in strict FK-safe child-to-parent order.
      await tx.run('DELETE FROM transaction_allocations;');
      await tx.run('DELETE FROM transactions WHERE reverses_event_id IS NOT NULL;');
      await tx.run('DELETE FROM transactions;');
      await tx.run('DELETE FROM loan_rate_periods;');
      await tx.run('DELETE FROM loans;');
      await tx.run('DELETE FROM accounts;');
      await tx.run('DELETE FROM people;');
    }
    // 1. People
    for (const p of snapshot.people) {
      await tx.run(
        `INSERT INTO people (
          id, name, phone, address, notes, archived, deleted_at_utc,
          version, created_at_utc, updated_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,phone=excluded.phone,address=excluded.address,notes=excluded.notes,archived=excluded.archived,version=excluded.version,updated_at_utc=excluded.updated_at_utc;`,
        [
          p.id,
          p.name,
          p.phone ?? null,
          p.address ?? null,
          p.notes ?? null,
          p.archived ? 1 : 0,
          Number(p.version ?? 1),
          syncedAt,
          syncedAt,
        ],
      );
    }

    // 2. Accounts (Cash / Bank / UPI / Wallet)
    for (const a of snapshot.accounts) {
      await tx.run(
        `INSERT INTO accounts (
          id, name, type, opening_balance_paise, archived, deleted_at_utc,
          version, created_at_utc, updated_at_utc
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,type=excluded.type,opening_balance_paise=excluded.opening_balance_paise,archived=excluded.archived,version=excluded.version;`,
        [
          a.id,
          a.name,
          a.accountType,
          a.openingBalancePaise,
          a.archived ? 1 : 0,
          Number(a.version ?? 1),
          syncedAt,
          syncedAt,
        ],
      );
    }

    // 3. Loans + effective-dated interest rate periods
    for (const l of snapshot.loans) {
      await tx.run(
        `INSERT INTO loans (
          id, person_id, direction, status, currency, agreed_principal_paise,
          interest_method, day_count_convention, include_start_date, calendar_month_proration,
          start_date, maturity_date, notes, deleted_at_utc, version,
          created_at_utc, updated_at_utc
        ) VALUES (?, ?, ?, ?, 'INR', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,maturity_date=excluded.maturity_date,notes=excluded.notes,version=excluded.version,updated_at_utc=excluded.updated_at_utc;`,
        [
          l.id,
          l.personId,
          l.direction,
          l.status,
          l.agreedPrincipalPaise,
          l.interestMethod,
          l.dayCountConvention,
          l.includeStartDate ? 1 : 0,
          l.calendarMonthProration ? 1 : 0,
          l.startDate,
          l.maturityDate ?? null,
          l.notes ?? null,
          Number(l.version ?? 1),
          syncedAt,
          syncedAt,
        ],
      );

      if (delta) await tx.run('DELETE FROM loan_rate_periods WHERE loan_id=?', [l.id]);
      for (let i = 0; i < l.rates.length; i++) {
        const rp = l.rates[i];
        await tx.run(
          `INSERT INTO loan_rate_periods (
            id, loan_id, effective_from, rate_ppm, rate_period, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?);`,
          [`rp-${l.id}-${rp.date}-${i}`, l.id, rp.date, rp.ppm, rp.period, syncedAt],
        );
      }
    }

    // 4. Transactions (insert non-reversals first so reverses_event_id FK always resolves)
    const nonReversals = snapshot.transactions.filter((t) => !t.reversesEventId);
    const reversals = snapshot.transactions.filter((t) => Boolean(t.reversesEventId));

    for (const t of [...nonReversals, ...reversals]) {
      await tx.run(
        `INSERT INTO transactions (
          id, idempotency_key, event_type, effective_date, recorded_at_utc,
          total_amount_paise, payment_method, reference_no, note, source_device, reverses_event_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'server', ?) ON CONFLICT(id) DO NOTHING;`,
        [
          t.id,
          `server-${t.id}`,
          t.eventType,
          t.effectiveDate,
          t.recordedAtUtc,
          t.totalAmountPaise,
          t.paymentMethod ?? null,
          t.referenceNo ?? null,
          t.note ?? null,
          t.reversesEventId ?? null,
        ],
      );

      for (let i = 0; i < t.allocations.length; i++) {
        const alloc = t.allocations[i];
        await tx.run(
          `INSERT INTO transaction_allocations (
            id, transaction_id, loan_id, account_id, component, amount_paise
          ) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING;`,
          [
            `alloc-${t.id}-${i}`,
            t.id,
            alloc.loanId,
            alloc.accountId ?? null,
            alloc.component,
            alloc.amountPaise,
          ],
        );
      }
    }

    if (portfolio) {
      const view = portfolio as {
        positions?: Record<string, { asOfDate: string }>;
        kpis?: { asOfDate: string };
      };
      const ids = await tx.all<{ id: string }>('SELECT id FROM loans');
      if (
        !view.kpis?.asOfDate ||
        !view.positions ||
        ids.length !== Object.keys(view.positions).length ||
        ids.some((l) => view.positions?.[l.id]?.asOfDate !== view.kpis?.asOfDate)
      )
        throw Error('Incomplete portfolio. Keeping the last verified snapshot.');
    }
    await tx.run('DELETE FROM portfolio_snapshot');
    if (portfolio) {
      if (portfolio.snapshot !== snapshot.snapshot) throw Error('Portfolio snapshot mismatch');
      await tx.run('INSERT INTO portfolio_snapshot(id,data) VALUES(1,?)', [
        JSON.stringify(portfolio),
      ]);
    }
    // 5. Checkpoint last successful server sync timestamp
    await tx.run('DELETE FROM balance_snapshot');
    if (report)
      await tx.run('INSERT INTO balance_snapshot(id,report) VALUES(1,?)', [JSON.stringify(report)]);
    await tx.run(
      `INSERT INTO sync_checkpoints (device_id, last_pulled_at_utc, last_server_cursor, updated_at_utc)
       VALUES (?, ?, 0, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         last_pulled_at_utc = excluded.last_pulled_at_utc,
         updated_at_utc = excluded.updated_at_utc;`,
      [CLOUD_SNAPSHOT_CHECKPOINT_KEY, syncedAt, syncedAt],
    );
  });
}
