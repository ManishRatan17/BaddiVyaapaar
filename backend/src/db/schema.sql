-- PostgreSQL cloud backup/sync schema (mirrors local SQLite ledger 1-to-1)
-- Every money amount is exact integer paise (BIGINT), never floating-point.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS people (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  notes TEXT,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at_utc TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (owner_id, id)
);

CREATE TABLE IF NOT EXISTS loans (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('LENT', 'BORROWED')),
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'SETTLED', 'WRITTEN_OFF', 'CANCELLED')),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  agreed_principal_paise BIGINT NOT NULL CHECK (agreed_principal_paise >= 0),
  interest_method TEXT NOT NULL CHECK (interest_method IN ('FLAT_SIMPLE', 'REDUCING_SIMPLE')),
  day_count_convention TEXT NOT NULL
    CHECK (day_count_convention IN ('THIRTY_DAY_MONTH', 'ACTUAL_365', 'ACTUAL_ACTUAL')),
  include_start_date BOOLEAN NOT NULL DEFAULT TRUE,
  start_date DATE NOT NULL,
  maturity_date DATE,
  notes TEXT,
  updated_at_utc TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, person_id) REFERENCES people(owner_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS loan_rate_periods (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  loan_id TEXT NOT NULL,
  effective_from DATE NOT NULL,
  rate_ppm BIGINT NOT NULL CHECK (rate_ppm >= 0),
  rate_period TEXT NOT NULL CHECK (rate_period IN ('MONTHLY', 'ANNUAL')),
  reason TEXT,
  created_at_utc TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, loan_id) REFERENCES loans(owner_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS transactions (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('OPENING_BALANCE', 'DISBURSEMENT', 'REPAYMENT', 'FEE', 'WAIVER', 'WRITE_OFF', 'REVERSAL')),
  effective_date DATE NOT NULL,
  recorded_at_utc TIMESTAMPTZ NOT NULL,
  payment_method TEXT
    CHECK (payment_method IS NULL OR payment_method IN ('CASH', 'UPI', 'BANK', 'CHEQUE')),
  reference_no TEXT,
  note TEXT,
  source_device TEXT NOT NULL DEFAULT 'mobile',
  reverses_event_id TEXT,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS transaction_allocations (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  loan_id TEXT NOT NULL,
  account_id TEXT,
  component TEXT NOT NULL
    CHECK (component IN ('PRINCIPAL', 'INTEREST', 'FEE', 'UNALLOCATED_CREDIT')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, transaction_id) REFERENCES transactions(owner_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (owner_id, loan_id) REFERENCES loans(owner_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_tx_owner_recorded
  ON transactions(owner_id, recorded_at_utc);
CREATE INDEX IF NOT EXISTS idx_people_owner_updated
  ON people(owner_id, updated_at_utc);
CREATE INDEX IF NOT EXISTS idx_loans_owner_updated
  ON loans(owner_id, updated_at_utc);
