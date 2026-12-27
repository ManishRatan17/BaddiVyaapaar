export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Versioned SQLite migrations for the local ledger.
 * Note: All money movements flow through `transactions` + `transaction_allocations`
 * (single source of truth). `OVERDUE` is derived dynamically, never stored.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial_ledger_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS people (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        phone TEXT,
        address TEXT,
        notes TEXT,
        archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
        created_at_utc TEXT NOT NULL,
        updated_at_utc TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('CASH', 'BANK', 'UPI', 'WALLET')),
        opening_balance_paise INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
        created_at_utc TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS loans (
        id TEXT PRIMARY KEY NOT NULL,
        person_id TEXT NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
        direction TEXT NOT NULL CHECK (direction IN ('LENT', 'BORROWED')),
        status TEXT NOT NULL DEFAULT 'ACTIVE'
          CHECK (status IN ('DRAFT', 'ACTIVE', 'SETTLED', 'WRITTEN_OFF', 'CANCELLED')),
        currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
        agreed_principal_paise INTEGER NOT NULL CHECK (agreed_principal_paise >= 0),
        interest_method TEXT NOT NULL CHECK (interest_method IN ('FLAT_SIMPLE', 'REDUCING_SIMPLE')),
        day_count_convention TEXT NOT NULL
          CHECK (day_count_convention IN ('THIRTY_DAY_MONTH', 'ACTUAL_365', 'ACTUAL_ACTUAL')),
        include_start_date INTEGER NOT NULL DEFAULT 1 CHECK (include_start_date IN (0, 1)),
        start_date TEXT NOT NULL,
        maturity_date TEXT,
        notes TEXT,
        created_at_utc TEXT NOT NULL,
        updated_at_utc TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_loans_person_id ON loans(person_id);
      CREATE INDEX IF NOT EXISTS idx_loans_direction ON loans(direction);

      CREATE TABLE IF NOT EXISTS loan_rate_periods (
        id TEXT PRIMARY KEY NOT NULL,
        loan_id TEXT NOT NULL REFERENCES loans(id) ON DELETE RESTRICT,
        effective_from TEXT NOT NULL,
        rate_ppm INTEGER NOT NULL CHECK (rate_ppm >= 0),
        rate_period TEXT NOT NULL CHECK (rate_period IN ('MONTHLY', 'ANNUAL')),
        created_at_utc TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rate_periods_loan_date
        ON loan_rate_periods(loan_id, effective_from);

      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        event_type TEXT NOT NULL
          CHECK (event_type IN ('OPENING_BALANCE', 'DISBURSEMENT', 'REPAYMENT', 'FEE', 'WAIVER', 'WRITE_OFF', 'REVERSAL')),
        effective_date TEXT NOT NULL,
        recorded_at_utc TEXT NOT NULL,
        payment_method TEXT
          CHECK (payment_method IS NULL OR payment_method IN ('CASH', 'UPI', 'BANK', 'CHEQUE')),
        reference_no TEXT,
        note TEXT,
        source_device TEXT NOT NULL DEFAULT 'local',
        reverses_event_id TEXT REFERENCES transactions(id) ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_transactions_effective_date
        ON transactions(effective_date);
      CREATE INDEX IF NOT EXISTS idx_transactions_reverses
        ON transactions(reverses_event_id);

      CREATE TABLE IF NOT EXISTS transaction_allocations (
        id TEXT PRIMARY KEY NOT NULL,
        transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
        loan_id TEXT NOT NULL REFERENCES loans(id) ON DELETE RESTRICT,
        account_id TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
        component TEXT NOT NULL
          CHECK (component IN ('PRINCIPAL', 'INTEREST', 'FEE', 'UNALLOCATED_CREDIT')),
        amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0)
      );

      CREATE INDEX IF NOT EXISTS idx_allocations_transaction_id
        ON transaction_allocations(transaction_id);
      CREATE INDEX IF NOT EXISTS idx_allocations_loan_id
        ON transaction_allocations(loan_id);

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        reason TEXT,
        created_at_utc TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_entity
        ON audit_events(entity_type, entity_id);

      CREATE TABLE IF NOT EXISTS sync_outbox (
        id TEXT PRIMARY KEY NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING'
          CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at_utc TEXT NOT NULL
      );
    `,
  },
];
