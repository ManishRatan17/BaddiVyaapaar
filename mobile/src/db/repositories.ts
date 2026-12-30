import { canReverseEvent } from '../domain/interestEngine.ts';
import type {
  LedgerAllocation,
  LedgerEvent,
  LoanTerms,
  RatePeriodChange,
} from '../domain/types.ts';
import type {
  AccountRecord,
  CreateAccountInput,
  CreateLoanInput,
  CreatePersonInput,
  LoanRecord,
  PersonRecord,
  PostTransactionInput,
  SqlExecutor,
} from './types.ts';

function toBigInt(value: number | bigint | string): bigint {
  return typeof value === 'bigint' ? value : BigInt(value);
}

function nowUtc(): string {
  return new Date().toISOString();
}

interface PersonRow {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  archived: number;
  deleted_at_utc: string | null;
  version: number;
  created_at_utc: string;
  updated_at_utc: string;
}

function mapPerson(row: PersonRow): PersonRecord {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    address: row.address,
    notes: row.notes,
    archived: row.archived === 1,
    deletedAtUtc: row.deleted_at_utc ?? null,
    version: Number(row.version ?? 1),
    createdAtUtc: row.created_at_utc,
    updatedAtUtc: row.updated_at_utc,
  };
}

interface AccountRow {
  id: string;
  name: string;
  type: AccountRecord['type'];
  exact_opening: string;
  archived: number;
  deleted_at_utc: string | null;
  version: number;
  created_at_utc: string;
  updated_at_utc: string;
}

function mapAccount(row: AccountRow): AccountRecord {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    openingBalancePaise: toBigInt(row.exact_opening),
    archived: row.archived === 1,
    deletedAtUtc: row.deleted_at_utc ?? null,
    version: Number(row.version ?? 1),
    createdAtUtc: row.created_at_utc,
    updatedAtUtc: row.updated_at_utc,
  };
}

interface LoanRow {
  id: string;
  person_id: string;
  direction: LoanRecord['direction'];
  status: LoanRecord['status'];
  currency: 'INR';
  exact_principal: string;
  interest_method: LoanRecord['interestMethod'];
  day_count_convention: LoanRecord['dayCountConvention'];
  calendar_month_proration: number;
  include_start_date: number;
  start_date: string;
  maturity_date: string | null;
  notes: string | null;
  deleted_at_utc: string | null;
  version: number;
  created_at_utc: string;
  updated_at_utc: string;
}

function mapLoan(row: LoanRow): LoanRecord {
  return {
    id: row.id,
    personId: row.person_id,
    direction: row.direction,
    status: row.status,
    currency: row.currency,
    agreedPrincipalPaise: toBigInt(row.exact_principal),
    interestMethod: row.interest_method,
    dayCountConvention: row.day_count_convention,
    calendarMonthProration: row.calendar_month_proration === 1,
    includeStartDate: row.include_start_date === 1,
    startDate: row.start_date,
    maturityDate: row.maturity_date,
    notes: row.notes,
    deletedAtUtc: row.deleted_at_utc ?? null,
    version: Number(row.version ?? 1),
    createdAtUtc: row.created_at_utc,
    updatedAtUtc: row.updated_at_utc,
  };
}

interface RatePeriodRow {
  effective_from: string;
  rate_ppm: string;
  rate_period: RatePeriodChange['ratePeriod'];
}

interface TransactionRow {
  id: string;
  event_type: LedgerEvent['type'];
  effective_date: string;
  recorded_at_utc: string;
  reverses_event_id: string | null;
  payment_method: LedgerEvent['paymentMethod'] | null;
  reference_no: string | null;
  note: string | null;
}

interface AllocationRow {
  transaction_id: string;
  loan_id: string;
  component: LedgerAllocation['component'];
  amount_paise: string;
}

export interface SyncOutboxRecord {
  id: string;
  entityType: string;
  entityId: string;
  payloadJson: string;
  status: 'PENDING' | 'SENT' | 'FAILED';
  attempts: number;
  createdAtUtc: string;
}

export function createRepositories(db: SqlExecutor) {
  /**
   * RETIRED (Cloud-First R1):
   * New offline queued writes are permanently disabled. Existing legacy rows in
   * `sync_outbox` are preserved untouched for inspection and never silently deleted.
   */
  const enqueueOutbox = async (
    _tx: SqlExecutor,
    _params: { entityType: string; entityId: string; payload: unknown; createdAtUtc: string }
  ) => {
    return;
  };

  const outbox = {
    async countLegacyPending(): Promise<number> {
      const row = await db.get<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM sync_outbox WHERE status IN ('PENDING', 'FAILED');"
      );
      return Number(row?.cnt ?? 0);
    },

    async listPending(limit = 50): Promise<SyncOutboxRecord[]> {
      const rows = await db.all<{
        id: string;
        entity_type: string;
        entity_id: string;
        payload_json: string;
        status: SyncOutboxRecord['status'];
        attempts: number;
        created_at_utc: string;
      }>(
        `SELECT id, entity_type, entity_id, payload_json, status, attempts, created_at_utc
         FROM sync_outbox
         WHERE status IN ('PENDING', 'FAILED')
         ORDER BY created_at_utc ASC
         LIMIT ?;`,
        [limit]
      );
      return rows.map((r) => ({
        id: r.id,
        entityType: r.entity_type,
        entityId: r.entity_id,
        payloadJson: r.payload_json,
        status: r.status,
        attempts: r.attempts,
        createdAtUtc: r.created_at_utc,
      }));
    },

    async markSent(ids: readonly string[]): Promise<void> {
      for (const id of ids) {
        await db.run(
          `UPDATE sync_outbox SET status = 'SENT', attempts = attempts + 1 WHERE id = ?;`,
          [id]
        );
      }
    },

    async markFailed(ids: readonly string[]): Promise<void> {
      for (const id of ids) {
        await db.run(
          `UPDATE sync_outbox SET status = 'FAILED', attempts = attempts + 1 WHERE id = ?;`,
          [id]
        );
      }
    },
  };

  const people = {
    async create(input: CreatePersonInput): Promise<PersonRecord> {
      const ts = nowUtc();
      await db.withTransaction(async (tx) => {
        await tx.run(
          `INSERT INTO people (id, name, phone, address, notes, archived, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?);`,
          [
            input.id,
            input.name.trim(),
            input.phone ?? null,
            input.address ?? null,
            input.notes ?? null,
            ts,
            ts,
          ]
        );
        await enqueueOutbox(tx, {
          entityType: 'person',
          entityId: input.id,
          createdAtUtc: ts,
          payload: {
            id: input.id,
            name: input.name.trim(),
            phone: input.phone ?? null,
            address: input.address ?? null,
            notes: input.notes ?? null,
            archived: false,
            updatedAtUtc: ts,
          },
        });
      });
      const created = await this.getById(input.id);
      if (!created) throw new Error('Failed to load newly created person.');
      return created;
    },

    async getById(id: string): Promise<PersonRecord | null> {
      const row = await db.get<PersonRow>('SELECT * FROM people WHERE id = ?;', [id]);
      return row ? mapPerson(row) : null;
    },

    async list(search?: string, includeArchived = false): Promise<PersonRecord[]> {
      const clauses: string[] = [];
      const params: string[] = [];

      if (!includeArchived) clauses.push('archived = 0 AND deleted_at_utc IS NULL');
      if (search && search.trim().length > 0) {
        clauses.push('name LIKE ?');
        params.push(`%${search.trim()}%`);
      }

      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = await db.all<PersonRow>(
        `SELECT * FROM people ${where} ORDER BY name ASC;`,
        params
      );
      return rows.map(mapPerson);
    },

    async softDelete(id: string): Promise<void> {
      const ts = nowUtc();
      await db.withTransaction(async (tx) => {
        await tx.run(
          `UPDATE people
           SET archived = 1, deleted_at_utc = ?, updated_at_utc = ?, version = version + 1
           WHERE id = ? AND deleted_at_utc IS NULL;`,
          [ts, ts, id]
        );
        const updated = await tx.get<PersonRow>('SELECT * FROM people WHERE id = ?;', [id]);
        if (updated) {
          await tx.run(
            `INSERT INTO audit_events (id, actor, action, entity_type, entity_id, reason, created_at_utc)
             VALUES (?, 'local', 'SOFT_DELETE', 'person', ?, 'Archived/soft-deleted', ?);`,
            [`audit-del-person-${id}-${ts}`, id, ts]
          );
          await enqueueOutbox(tx, {
            entityType: 'person',
            entityId: `${id}-v${updated.version}`,
            createdAtUtc: ts,
            payload: {
              id: updated.id,
              name: updated.name,
              phone: updated.phone,
              address: updated.address,
              notes: updated.notes,
              archived: true,
              deletedAtUtc: updated.deleted_at_utc,
              version: Number(updated.version),
              updatedAtUtc: ts,
            },
          });
        }
      });
    },
  };

  const accounts = {
    async create(input: CreateAccountInput): Promise<AccountRecord> {
      const ts = nowUtc();
      await db.withTransaction(async (tx) => {
        await tx.run(
          `INSERT INTO accounts (
            id, name, type, opening_balance_paise, archived, deleted_at_utc,
            version, created_at_utc, updated_at_utc
          ) VALUES (?, ?, ?, ?, 0, NULL, 1, ?, ?);`,
          [input.id, input.name.trim(), input.type, input.openingBalancePaise.toString(), ts, ts]
        );
        await enqueueOutbox(tx, {
          entityType: 'account',
          entityId: input.id,
          createdAtUtc: ts,
          payload: {
            id: input.id,
            name: input.name.trim(),
            accountType: input.type,
            openingBalancePaise: input.openingBalancePaise.toString(),
            archived: false,
            version: 1,
            updatedAtUtc: ts,
          },
        });
      });
      const created = await this.getById(input.id);
      if (!created) throw new Error('Failed to load newly created account.');
      return created;
    },

    async getById(id: string): Promise<AccountRecord | null> {
      const row = await db.get<AccountRow>('SELECT *,CAST(opening_balance_paise AS TEXT) AS exact_opening FROM accounts WHERE id = ?;', [id]);
      return row ? mapAccount(row) : null;
    },

    async list(includeArchived = false): Promise<AccountRecord[]> {
      const where = includeArchived ? '' : 'WHERE archived = 0 AND deleted_at_utc IS NULL';
      const rows = await db.all<AccountRow>(
        `SELECT *,CAST(opening_balance_paise AS TEXT) AS exact_opening FROM accounts ${where} ORDER BY name ASC;`
      );
      return rows.map(mapAccount);
    },
  };

  const ledger = {
    /**
     * Atomically post an immutable transaction, its allocations, and an audit event.
     * Returns `{ posted: false, existingId }` if `idempotencyKey` was already processed.
     */
    async postTransaction(
      input: PostTransactionInput,
      executor: SqlExecutor = db,
      inTransaction = false
    ): Promise<{ posted: boolean; eventId: string }> {
      if (input.type === 'REVERSAL' && !input.reversesEventId) {
        throw new Error('REVERSAL transactions must specify reversesEventId.');
      }
      if (input.type !== 'REVERSAL' && input.reversesEventId) {
        throw new Error('Only REVERSAL transactions may specify reversesEventId.');
      }
      if (input.type === 'REVERSAL' && input.allocations.length > 0) {
        throw new Error('REVERSAL transactions cannot contain allocations.');
      }

      let allocationSumPaise = 0n;
      for (const alloc of input.allocations) {
        if (alloc.amountPaise < 0n) {
          throw new Error('Negative allocation amounts are forbidden.');
        }
        allocationSumPaise += alloc.amountPaise;
      }

      const totalAmountPaise = input.totalAmountPaise ?? allocationSumPaise;
      if (totalAmountPaise !== allocationSumPaise) {
        throw new Error(
          `Allocation mismatch: expected total ${totalAmountPaise} paise, got ${allocationSumPaise} paise.`
        );
      }

      const execute = async (tx: SqlExecutor) => {
        const existing = await tx.get<{ id: string }>(
          'SELECT id FROM transactions WHERE idempotency_key = ?;',
          [input.idempotencyKey]
        );
        if (existing) {
          return { posted: false, eventId: existing.id };
        }

        const ts = nowUtc();
        await tx.run(
          `INSERT INTO transactions (
            id, idempotency_key, event_type, effective_date, recorded_at_utc,
            total_amount_paise, payment_method, reference_no, note, source_device, reverses_event_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            input.id,
            input.idempotencyKey,
            input.type,
            input.effectiveDate,
            ts,
            totalAmountPaise.toString(),
            input.paymentMethod ?? null,
            input.referenceNo ?? null,
            input.note ?? null,
            input.sourceDevice ?? 'local',
            input.reversesEventId ?? null,
          ]
        );

        for (const alloc of input.allocations) {
          await tx.run(
            `INSERT INTO transaction_allocations (
              id, transaction_id, loan_id, account_id, component, amount_paise
            ) VALUES (?, ?, ?, ?, ?, ?);`,
            [
              alloc.id,
              input.id,
              alloc.loanId,
              alloc.accountId ?? null,
              alloc.component,
              alloc.amountPaise.toString(),
            ]
          );
        }

        await tx.run(
          `INSERT INTO audit_events (id, actor, action, entity_type, entity_id, reason, created_at_utc)
           VALUES (?, ?, ?, ?, ?, ?, ?);`,
          [
            `audit-${input.id}`,
            input.sourceDevice ?? 'local',
            input.type,
            'transaction',
            input.id,
            input.note ?? null,
            ts,
          ]
        );

        await enqueueOutbox(tx, {
          entityType: 'transaction',
          entityId: input.id,
          createdAtUtc: ts,
          payload: {
            id: input.id,
            idempotencyKey: input.idempotencyKey,
            type: input.type,
            effectiveDate: input.effectiveDate,
            recordedAtUtc: ts,
            totalAmountPaise: totalAmountPaise.toString(),
            paymentMethod: input.paymentMethod ?? null,
            referenceNo: input.referenceNo ?? null,
            note: input.note ?? null,
            sourceDevice: input.sourceDevice ?? 'local',
            reversesEventId: input.reversesEventId ?? null,
            allocations: input.allocations.map((a) => ({
              id: a.id,
              loanId: a.loanId,
              accountId: a.accountId ?? null,
              component: a.component,
              amountPaise: a.amountPaise.toString(),
            })),
          },
        });

        return { posted: true, eventId: input.id };
      };

      // Avoid nested transactions when called inside an active transaction (e.g. loans.create()).
      return inTransaction ? execute(executor) : executor.withTransaction(execute);
    },

    async reverseTransaction(params: {
      reversalId: string;
      idempotencyKey: string;
      reversesEventId: string;
      effectiveDate: string;
      reason: string;
      nowMs?: number;
    }): Promise<{ posted: boolean; eventId: string }> {
      const target = await db.get<{ id: string; recorded_at_utc: string; event_type: string }>(
        'SELECT id, recorded_at_utc, event_type FROM transactions WHERE id = ?;',
        [params.reversesEventId]
      );
      if (!target) {
        throw new Error('Transaction to reverse was not found.');
      }
      if (target.event_type === 'REVERSAL') {
        throw new Error('A reversal entry cannot be reversed.');
      }
      if (!canReverseEvent(target.recorded_at_utc, params.nowMs)) {
        throw new Error(
          'Reversal window expired. Transactions can only be reversed within 2 minutes of recording.'
        );
      }

      return this.postTransaction({
        id: params.reversalId,
        idempotencyKey: params.idempotencyKey,
        type: 'REVERSAL',
        effectiveDate: params.effectiveDate,
        reversesEventId: params.reversesEventId,
        note: params.reason,
        allocations: [],
      });
    },

    async listEventsForLoan(loanId: string): Promise<LedgerEvent[]> {
      const txRows = await db.all<TransactionRow>(
        `SELECT DISTINCT t.id, t.event_type, t.effective_date, t.recorded_at_utc,
                t.reverses_event_id, t.payment_method, t.reference_no, t.note
         FROM transactions t
         LEFT JOIN transaction_allocations a ON a.transaction_id = t.id
         WHERE a.loan_id = ?
            OR t.reverses_event_id IN (
              SELECT DISTINCT transaction_id FROM transaction_allocations WHERE loan_id = ?
            )
         ORDER BY t.effective_date ASC, t.recorded_at_utc ASC;`,
        [loanId, loanId]
      );

      if (txRows.length === 0) return [];

      const allocRows = await db.all<AllocationRow>(
        `SELECT transaction_id, loan_id, component, CAST(amount_paise AS TEXT) AS amount_paise
         FROM transaction_allocations
         WHERE loan_id = ?;`,
        [loanId]
      );

      const allocsByTx = new Map<string, LedgerAllocation[]>();
      for (const row of allocRows) {
        const list = allocsByTx.get(row.transaction_id) ?? [];
        list.push({
          loanId: row.loan_id,
          component: row.component,
          amountPaise: toBigInt(row.amount_paise),
        });
        allocsByTx.set(row.transaction_id, list);
      }

      return txRows.map((row) => ({
        id: row.id,
        type: row.event_type,
        effectiveDate: row.effective_date,
        recordedAtUtc: row.recorded_at_utc,
        reversesEventId: row.reverses_event_id ?? undefined,
        paymentMethod: row.payment_method ?? undefined,
        referenceNo: row.reference_no ?? undefined,
        note: row.note ?? undefined,
        allocations: allocsByTx.get(row.id) ?? [],
      }));
    },
  };

  const loans = {
    async create(input: CreateLoanInput): Promise<LoanRecord> {
      const ts = nowUtc();
      await db.withTransaction(async (tx) => {
        await tx.run(
          `INSERT INTO loans (
            id, person_id, direction, status, currency, agreed_principal_paise,
            interest_method, day_count_convention, include_start_date,
            start_date, maturity_date, notes, created_at_utc, updated_at_utc
          ) VALUES (?, ?, ?, 'ACTIVE', 'INR', ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            input.id,
            input.personId,
            input.direction,
            input.agreedPrincipalPaise.toString(),
            input.interestMethod,
            input.dayCountConvention,
            input.includeStartDate === false ? 0 : 1,
            input.startDate,
            input.maturityDate ?? null,
            input.notes ?? null,
            ts,
            ts,
          ]
        );

        await tx.run(
          `INSERT INTO loan_rate_periods (id, loan_id, effective_from, rate_ppm, rate_period, created_at_utc)
           VALUES (?, ?, ?, ?, ?, ?);`,
          [
            input.ratePeriodId,
            input.id,
            input.startDate,
            input.initialRatePpm.toString(),
            input.initialRatePeriod,
            ts,
          ]
        );

        await enqueueOutbox(tx, {
          entityType: 'loan',
          entityId: input.id,
          createdAtUtc: ts,
          payload: {
            id: input.id,
            personId: input.personId,
            direction: input.direction,
            status: 'ACTIVE',
            currency: 'INR',
            agreedPrincipalPaise: input.agreedPrincipalPaise.toString(),
            interestMethod: input.interestMethod,
            dayCountConvention: input.dayCountConvention,
            includeStartDate: input.includeStartDate !== false,
            startDate: input.startDate,
            maturityDate: input.maturityDate ?? null,
            notes: input.notes ?? null,
            updatedAtUtc: ts,
            initialRatePeriod: {
              id: input.ratePeriodId,
              effectiveFrom: input.startDate,
              ratePpm: input.initialRatePpm.toString(),
              ratePeriod: input.initialRatePeriod,
            },
          },
        });

        if (input.initialDisbursement) {
          const d = input.initialDisbursement;
          await ledger.postTransaction(
            {
              id: d.eventId,
              idempotencyKey: d.idempotencyKey,
              type: d.isOpeningBalance ? 'OPENING_BALANCE' : 'DISBURSEMENT',
              effectiveDate: d.effectiveDate,
              paymentMethod: d.paymentMethod,
              referenceNo: d.referenceNo,
              allocations: [
                {
                  id: `alloc-${d.eventId}-principal`,
                  loanId: input.id,
                  accountId: d.accountId,
                  component: 'PRINCIPAL',
                  amountPaise: d.amountPaise,
                },
              ],
            },
            tx,
            true
          );
        }
      });

      const created = await this.getById(input.id);
      if (!created) throw new Error('Failed to load newly created loan.');
      return created;
    },

    async getById(id: string): Promise<LoanRecord | null> {
      const row = await db.get<LoanRow>('SELECT *,CAST(agreed_principal_paise AS TEXT) AS exact_principal FROM loans WHERE id = ?;', [id]);
      return row ? mapLoan(row) : null;
    },

    async listByDirection(direction: LoanRecord['direction']): Promise<LoanRecord[]> {
      const rows = await db.all<LoanRow>(
        'SELECT *,CAST(agreed_principal_paise AS TEXT) AS exact_principal FROM loans WHERE direction = ? ORDER BY start_date DESC;',
        [direction]
      );
      return rows.map(mapLoan);
    },

    async addRatePeriod(params: {
      id: string;
      loanId: string;
      effectiveFrom: string;
      ratePpm: bigint;
      ratePeriod: RatePeriodChange['ratePeriod'];
      reason?: string;
    }): Promise<void> {
      const ts = nowUtc();
      await db.withTransaction(async (tx) => {
        await tx.run(
          `INSERT INTO loan_rate_periods (id, loan_id, effective_from, rate_ppm, rate_period, created_at_utc)
           VALUES (?, ?, ?, ?, ?, ?);`,
          [
            params.id,
            params.loanId,
            params.effectiveFrom,
            params.ratePpm.toString(),
            params.ratePeriod,
            ts,
          ]
        );
        await tx.run(
          `INSERT INTO audit_events (id, actor, action, entity_type, entity_id, reason, created_at_utc)
           VALUES (?, ?, 'RATE_CHANGE', 'loan', ?, ?, ?);`,
          [
            `audit-${params.id}`,
            'local',
            params.loanId,
            params.reason ?? `Rate changed effective ${params.effectiveFrom}`,
            ts,
          ]
        );
        await enqueueOutbox(tx, {
          entityType: 'rate_period',
          entityId: params.id,
          createdAtUtc: ts,
          payload: {
            id: params.id,
            loanId: params.loanId,
            effectiveFrom: params.effectiveFrom,
            ratePpm: params.ratePpm.toString(),
            ratePeriod: params.ratePeriod,
            reason: params.reason ?? null,
            createdAtUtc: ts,
          },
        });
      });
    },

    async getTerms(loanId: string): Promise<LoanTerms | null> {
      const loan = await this.getById(loanId);
      if (!loan) return null;

      const rateRows = await db.all<RatePeriodRow>(
        `SELECT effective_from, CAST(rate_ppm AS TEXT) AS rate_ppm, rate_period
         FROM loan_rate_periods
         WHERE loan_id = ?
         ORDER BY effective_from ASC;`,
        [loanId]
      );

      return {
        id: loan.id,
        direction: loan.direction,
        currency: loan.currency,
        agreedPrincipalPaise: loan.agreedPrincipalPaise,
        interestMethod: loan.interestMethod,
        dayCountConvention: loan.dayCountConvention,
        calendarMonthProration: loan.calendarMonthProration,
        includeStartDate: loan.includeStartDate,
        ratePeriods: rateRows.map((r) => ({
          effectiveFrom: r.effective_from,
          ratePpm: toBigInt(r.rate_ppm),
          ratePeriod: r.rate_period,
        })),
      };
    },
  };

  return { people, accounts, loans, ledger, outbox };
}
