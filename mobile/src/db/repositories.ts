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
  const outbox = {
    async countLegacyPending(): Promise<number> {
      const row = await db.get<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM sync_outbox WHERE status IN ('PENDING', 'FAILED');",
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
        [limit],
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
  };
  const people = {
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
        params,
      );
      return rows.map(mapPerson);
    },
  };
  const accounts = {
    async getById(id: string): Promise<AccountRecord | null> {
      const row = await db.get<AccountRow>(
        'SELECT *,CAST(opening_balance_paise AS TEXT) AS exact_opening FROM accounts WHERE id = ?;',
        [id],
      );
      return row ? mapAccount(row) : null;
    },

    async list(includeArchived = false): Promise<AccountRecord[]> {
      const where = includeArchived ? '' : 'WHERE archived = 0 AND deleted_at_utc IS NULL';
      const rows = await db.all<AccountRow>(
        `SELECT *,CAST(opening_balance_paise AS TEXT) AS exact_opening FROM accounts ${where} ORDER BY name ASC;`,
      );
      return rows.map(mapAccount);
    },
  };

  const ledger = {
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
        [loanId, loanId],
      );

      if (txRows.length === 0) return [];

      const allocRows = await db.all<AllocationRow>(
        `SELECT transaction_id, loan_id, component, CAST(amount_paise AS TEXT) AS amount_paise
         FROM transaction_allocations
         WHERE loan_id = ?;`,
        [loanId],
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
    async getById(id: string): Promise<LoanRecord | null> {
      const row = await db.get<LoanRow>(
        'SELECT *,CAST(agreed_principal_paise AS TEXT) AS exact_principal FROM loans WHERE id = ?;',
        [id],
      );
      return row ? mapLoan(row) : null;
    },

    async listByDirection(direction: LoanRecord['direction']): Promise<LoanRecord[]> {
      const rows = await db.all<LoanRow>(
        'SELECT *,CAST(agreed_principal_paise AS TEXT) AS exact_principal FROM loans WHERE direction = ? ORDER BY start_date DESC;',
        [direction],
      );
      return rows.map(mapLoan);
    },

    async getTerms(loanId: string): Promise<LoanTerms | null> {
      const loan = await this.getById(loanId);
      if (!loan) return null;

      const rateRows = await db.all<RatePeriodRow>(
        `SELECT effective_from, CAST(rate_ppm AS TEXT) AS rate_ppm, rate_period
         FROM loan_rate_periods
         WHERE loan_id = ?
         ORDER BY effective_from ASC;`,
        [loanId],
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

export async function readLoanDetails(db: SqlExecutor) {
  const [events, allocations, rates] = await Promise.all([
    db.all<TransactionRow>(
      'SELECT id,event_type,effective_date,recorded_at_utc,reverses_event_id,payment_method,reference_no,note FROM transactions ORDER BY effective_date,recorded_at_utc,id',
    ),
    db.all<AllocationRow>(
      'SELECT transaction_id,loan_id,component,CAST(amount_paise AS TEXT) AS amount_paise FROM transaction_allocations',
    ),
    db.all<RatePeriodRow & { loan_id: string }>(
      'SELECT loan_id,effective_from,CAST(rate_ppm AS TEXT) AS rate_ppm,rate_period FROM loan_rate_periods ORDER BY effective_from',
    ),
  ]);
  const byTx = new Map<string, Map<string, LedgerAllocation[]>>();
  const byLoan = new Map<string, LedgerEvent[]>();
  const byRate = new Map<string, RatePeriodChange[]>();
  for (const r of rates) {
    const list = byRate.get(r.loan_id) ?? [];
    list.push({
      effectiveFrom: r.effective_from,
      ratePpm: BigInt(r.rate_ppm),
      ratePeriod: r.rate_period,
    });
    byRate.set(r.loan_id, list);
  }
  for (const a of allocations) {
    const loans = byTx.get(a.transaction_id) ?? new Map<string, LedgerAllocation[]>();
    const list = loans.get(a.loan_id) ?? [];
    list.push({ loanId: a.loan_id, component: a.component, amountPaise: BigInt(a.amount_paise) });
    loans.set(a.loan_id, list);
    byTx.set(a.transaction_id, loans);
  }
  for (const t of events) {
    for (const [id, items] of byTx.get(t.reverses_event_id ?? t.id) ?? []) {
      const list = byLoan.get(id) ?? [];
      list.push({
        id: t.id,
        type: t.event_type,
        effectiveDate: t.effective_date,
        recordedAtUtc: t.recorded_at_utc,
        paymentMethod: t.payment_method ?? undefined,
        referenceNo: t.reference_no ?? undefined,
        note: t.note ?? undefined,
        reversesEventId: t.reverses_event_id ?? undefined,
        allocations: t.reverses_event_id ? [] : items,
      });
      byLoan.set(id, list);
    }
  }
  return { byLoan, byRate };
}
