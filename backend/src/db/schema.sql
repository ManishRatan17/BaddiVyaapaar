-- PostgreSQL cloud backup/sync schema (mirrors local SQLite ledger v2)
-- Every monetary value is exact integer paise (BIGINT), never floating-point.
-- All financial foreign keys use ON DELETE RESTRICT to protect ledger history.
-- Mutable records use soft deletion (archived / deleted_at_utc) and version tracking.

-- ---------------------------------------------------------------------------
-- 1. Users (owner accounts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  -- Store salted password/PIN hash only (Argon2id/scrypt), never plaintext.
  password_hash TEXT,
  deleted_at_utc TIMESTAMPTZ,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- 2. People (borrowers, lenders, or both)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS people (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  notes TEXT,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at_utc TIMESTAMPTZ,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at_utc TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (owner_id, id)
);

-- ---------------------------------------------------------------------------
-- 3. Accounts (cash, bank, UPI, wallet balances)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS accounts (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('CASH', 'BANK', 'UPI', 'WALLET')),
  opening_balance_paise BIGINT NOT NULL DEFAULT 0,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at_utc TIMESTAMPTZ,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_id, id)
);

-- ---------------------------------------------------------------------------
-- 4. Loans (receivables LENT & payables BORROWED; OVERDUE is derived, never stored)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS loans (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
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
  calendar_month_proration BOOLEAN NOT NULL DEFAULT FALSE,
  start_date DATE NOT NULL,
  maturity_date DATE,
  notes TEXT,
  deleted_at_utc TIMESTAMPTZ,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at_utc TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (owner_id, id),
  CHECK (maturity_date IS NULL OR maturity_date >= start_date),
  FOREIGN KEY (owner_id, person_id) REFERENCES people(owner_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------------
-- 5. Effective-dated interest rate periods (no duplicate loan + date)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS loan_rate_periods (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  id TEXT NOT NULL,
  loan_id TEXT NOT NULL,
  effective_from DATE NOT NULL,
  rate_ppm BIGINT NOT NULL CHECK (rate_ppm >= 0),
  rate_period TEXT NOT NULL CHECK (rate_period IN ('MONTHLY', 'ANNUAL')),
  reason TEXT,
  created_at_utc TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, loan_id, effective_from),
  FOREIGN KEY (owner_id, loan_id) REFERENCES loans(owner_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------------
-- 6. Immutable posted transactions (single source of truth for money movements)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS transactions (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('OPENING_BALANCE', 'DISBURSEMENT', 'REPAYMENT', 'FEE', 'WAIVER', 'WRITE_OFF', 'REVERSAL')),
  effective_date DATE NOT NULL,
  recorded_at_utc TIMESTAMPTZ NOT NULL,
  total_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_amount_paise >= 0),
  payment_method TEXT
    CHECK (payment_method IS NULL OR payment_method IN ('CASH', 'UPI', 'BANK', 'CHEQUE')),
  reference_no TEXT,
  note TEXT,
  source_device TEXT NOT NULL DEFAULT 'mobile',
  reverses_event_id TEXT,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, idempotency_key),
  CHECK (reverses_event_id IS NULL OR reverses_event_id <> id),
  CHECK (
    (event_type = 'REVERSAL' AND reverses_event_id IS NOT NULL AND total_amount_paise = 0)
    OR (event_type <> 'REVERSAL' AND reverses_event_id IS NULL)
  ),
  FOREIGN KEY (owner_id, reverses_event_id)
    REFERENCES transactions(owner_id, id) ON DELETE RESTRICT
);

-- Prevent reversing the same transaction more than once.
CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_unique_reversal
  ON transactions(owner_id, reverses_event_id)
  WHERE reverses_event_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 7. Transaction allocations (principal, interest, fee, unallocated credit)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS transaction_allocations (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  loan_id TEXT NOT NULL,
  account_id TEXT,
  component TEXT NOT NULL
    CHECK (component IN ('PRINCIPAL', 'INTEREST', 'FEE', 'UNALLOCATED_CREDIT')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, transaction_id) REFERENCES transactions(owner_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (owner_id, loan_id) REFERENCES loans(owner_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (owner_id, account_id) REFERENCES accounts(owner_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------------
-- 8. Deferrable trigger: allocations MUST sum to transactions.total_amount_paise
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_verify_transaction_total()
RETURNS TRIGGER AS $$
DECLARE
  v_owner_id TEXT;
  v_tx_id TEXT;
  v_event_type TEXT;
  v_expected_total BIGINT;
  v_alloc_sum BIGINT;
  v_alloc_count BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'transactions' THEN
    v_owner_id := COALESCE(NEW.owner_id, OLD.owner_id);
    v_tx_id := COALESCE(NEW.id, OLD.id);
  ELSE
    v_owner_id := COALESCE(NEW.owner_id, OLD.owner_id);
    v_tx_id := COALESCE(NEW.transaction_id, OLD.transaction_id);
  END IF;

  SELECT event_type, total_amount_paise
    INTO v_event_type, v_expected_total
    FROM transactions
   WHERE owner_id = v_owner_id AND id = v_tx_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM(amount_paise), 0), COUNT(*)
    INTO v_alloc_sum, v_alloc_count
    FROM transaction_allocations
   WHERE owner_id = v_owner_id AND transaction_id = v_tx_id;

  IF v_event_type = 'REVERSAL' AND v_alloc_count > 0 THEN
    RAISE EXCEPTION 'Reversal transaction % cannot contain allocations', v_tx_id;
  END IF;

  IF v_event_type <> 'REVERSAL' AND v_alloc_sum <> v_expected_total THEN
    RAISE EXCEPTION
      'Allocation mismatch on transaction %: expected % paise, got % paise',
      v_tx_id, v_expected_total, v_alloc_sum;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_tx_verify_total ON transactions;
CREATE CONSTRAINT TRIGGER trg_tx_verify_total
  AFTER INSERT OR UPDATE ON transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fn_verify_transaction_total();

DROP TRIGGER IF EXISTS trg_alloc_verify_total ON transaction_allocations;
CREATE CONSTRAINT TRIGGER trg_alloc_verify_total
  AFTER INSERT OR UPDATE OR DELETE ON transaction_allocations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fn_verify_transaction_total();

-- ---------------------------------------------------------------------------
-- 9. Append-only audit events & sync checkpoints
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_events (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  id TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  reason TEXT,
  metadata_json JSONB,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_id, id)
);

CREATE TABLE IF NOT EXISTS sync_checkpoints (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  device_id TEXT NOT NULL,
  last_pulled_at_utc TIMESTAMPTZ,
  last_server_cursor BIGINT NOT NULL DEFAULT 0,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_id, device_id)
);

-- ---------------------------------------------------------------------------
-- 10. Performance indexes (loan history, transactions, monthly reports)
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_people_owner_updated
  ON people(owner_id, updated_at_utc);
CREATE INDEX IF NOT EXISTS idx_people_owner_active_name
  ON people(owner_id, name)
  WHERE archived = FALSE AND deleted_at_utc IS NULL;

CREATE INDEX IF NOT EXISTS idx_accounts_owner_updated
  ON accounts(owner_id, updated_at_utc);

CREATE INDEX IF NOT EXISTS idx_loans_owner_updated
  ON loans(owner_id, updated_at_utc);
CREATE INDEX IF NOT EXISTS idx_loans_owner_person
  ON loans(owner_id, person_id);
CREATE INDEX IF NOT EXISTS idx_loans_owner_direction_status
  ON loans(owner_id, direction, status)
  WHERE deleted_at_utc IS NULL;

CREATE INDEX IF NOT EXISTS idx_rate_periods_owner_loan_date
  ON loan_rate_periods(owner_id, loan_id, effective_from);

CREATE INDEX IF NOT EXISTS idx_tx_owner_recorded
  ON transactions(owner_id, recorded_at_utc);
CREATE INDEX IF NOT EXISTS idx_tx_owner_effective_date
  ON transactions(owner_id, effective_date DESC);
CREATE INDEX IF NOT EXISTS idx_tx_owner_type_date
  ON transactions(owner_id, event_type, effective_date);

CREATE INDEX IF NOT EXISTS idx_tx_alloc_owner_loan_tx
  ON transaction_allocations(owner_id, loan_id, transaction_id);
CREATE INDEX IF NOT EXISTS idx_tx_alloc_owner_tx
  ON transaction_allocations(owner_id, transaction_id);
CREATE INDEX IF NOT EXISTS idx_tx_alloc_owner_component
  ON transaction_allocations(owner_id, component, loan_id);
CREATE INDEX IF NOT EXISTS idx_tx_alloc_owner_account
  ON transaction_allocations(owner_id, account_id)
  WHERE account_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_audit_owner_entity
  ON audit_events(owner_id, entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- 11. Financial accuracy views (strictly exclude reversed transactions)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_active_transactions WITH (security_invoker = true) AS
SELECT t.*
FROM transactions t
WHERE t.event_type <> 'REVERSAL'
  AND NOT EXISTS (
    SELECT 1
    FROM transactions r
    WHERE r.owner_id = t.owner_id
      AND r.event_type = 'REVERSAL'
      AND r.reverses_event_id = t.id
  );

CREATE OR REPLACE VIEW v_loan_cash_summary WITH (security_invoker = true) AS
SELECT
  l.owner_id,
  l.id AS loan_id,
  l.person_id,
  l.direction,
  l.status,
  COALESCE(SUM(CASE
    WHEN t.event_type IN ('OPENING_BALANCE', 'DISBURSEMENT') AND a.component = 'PRINCIPAL'
    THEN a.amount_paise ELSE 0 END), 0) AS principal_disbursed_paise,
  COALESCE(SUM(CASE
    WHEN t.event_type = 'REPAYMENT' AND a.component = 'PRINCIPAL'
    THEN a.amount_paise ELSE 0 END), 0) AS principal_repaid_paise,
  COALESCE(SUM(CASE
    WHEN t.event_type = 'WRITE_OFF' AND a.component = 'PRINCIPAL'
    THEN a.amount_paise ELSE 0 END), 0) AS principal_written_off_paise,
  COALESCE(SUM(CASE
    WHEN t.event_type = 'REPAYMENT' AND a.component = 'INTEREST'
    THEN a.amount_paise ELSE 0 END), 0) AS interest_settled_paise,
  COALESCE(SUM(CASE
    WHEN t.event_type IN ('WAIVER', 'WRITE_OFF') AND a.component = 'INTEREST'
    THEN a.amount_paise ELSE 0 END), 0) AS interest_waived_paise,
  COALESCE(SUM(CASE
    WHEN t.event_type IN ('OPENING_BALANCE', 'DISBURSEMENT', 'FEE') AND a.component = 'FEE'
    THEN a.amount_paise ELSE 0 END), 0) AS fees_charged_paise,
  COALESCE(SUM(CASE
    WHEN t.event_type IN ('REPAYMENT', 'WAIVER') AND a.component = 'FEE'
    THEN a.amount_paise ELSE 0 END), 0) AS fees_settled_paise,
  COALESCE(SUM(CASE
    WHEN t.event_type = 'REPAYMENT' AND a.component = 'UNALLOCATED_CREDIT'
    THEN a.amount_paise ELSE 0 END), 0) AS unallocated_credit_paise
FROM loans l
LEFT JOIN transaction_allocations a
  ON a.owner_id = l.owner_id AND a.loan_id = l.id
LEFT JOIN v_active_transactions t
  ON t.owner_id = a.owner_id AND t.id = a.transaction_id
GROUP BY l.owner_id, l.id, l.person_id, l.direction, l.status;

CREATE OR REPLACE VIEW v_monthly_cash_flow WITH (security_invoker = true) AS
SELECT
  t.owner_id,
  DATE_TRUNC('month', t.effective_date)::DATE AS month_start,
  COALESCE(SUM(CASE
    WHEN l.direction = 'LENT' AND t.event_type IN ('DISBURSEMENT', 'OPENING_BALANCE') AND a.component = 'PRINCIPAL'
    THEN a.amount_paise ELSE 0 END), 0) AS money_lent_paise,
  COALESCE(SUM(CASE
    WHEN l.direction = 'BORROWED' AND t.event_type IN ('DISBURSEMENT', 'OPENING_BALANCE') AND a.component = 'PRINCIPAL'
    THEN a.amount_paise ELSE 0 END), 0) AS money_borrowed_paise,
  COALESCE(SUM(CASE
    WHEN l.direction = 'LENT' AND t.event_type = 'REPAYMENT' AND a.component = 'PRINCIPAL'
    THEN a.amount_paise ELSE 0 END), 0) AS principal_recovered_paise,
  COALESCE(SUM(CASE
    WHEN l.direction = 'BORROWED' AND t.event_type = 'REPAYMENT' AND a.component = 'PRINCIPAL'
    THEN a.amount_paise ELSE 0 END), 0) AS principal_repaid_paise,
  COALESCE(SUM(CASE
    WHEN l.direction = 'LENT' AND t.event_type = 'REPAYMENT' AND a.component = 'INTEREST'
    THEN a.amount_paise ELSE 0 END), 0) AS interest_received_paise,
  COALESCE(SUM(CASE
    WHEN l.direction = 'BORROWED' AND t.event_type = 'REPAYMENT' AND a.component = 'INTEREST'
    THEN a.amount_paise ELSE 0 END), 0) AS interest_paid_paise,
  COALESCE(SUM(CASE
    WHEN l.direction = 'LENT' AND t.event_type = 'REPAYMENT' AND a.component = 'INTEREST' THEN a.amount_paise
    WHEN l.direction = 'BORROWED' AND t.event_type = 'REPAYMENT' AND a.component = 'INTEREST' THEN -a.amount_paise
    ELSE 0 END), 0) AS net_interest_cash_flow_paise,
  COALESCE(SUM(CASE
    WHEN l.direction = 'LENT' AND t.event_type = 'REPAYMENT' AND a.component = 'FEE'
    THEN a.amount_paise ELSE 0 END), 0) AS fees_received_paise,
  COALESCE(SUM(CASE
    WHEN l.direction = 'BORROWED' AND t.event_type = 'REPAYMENT' AND a.component = 'FEE'
    THEN a.amount_paise ELSE 0 END), 0) AS fees_paid_paise
FROM v_active_transactions t
JOIN transaction_allocations a
  ON a.owner_id = t.owner_id AND a.transaction_id = t.id
JOIN loans l
  ON l.owner_id = a.owner_id AND l.id = a.loan_id
GROUP BY t.owner_id, DATE_TRUNC('month', t.effective_date)::DATE;

CREATE OR REPLACE VIEW v_account_balances WITH (security_invoker = true) AS
SELECT
  acc.owner_id,
  acc.id AS account_id,
  acc.name,
  acc.account_type,
  acc.opening_balance_paise,
  acc.opening_balance_paise + COALESCE(SUM(CASE
    -- Cash inflows: borrowed principal received, lent repayments collected
    WHEN l.direction = 'BORROWED' AND t.event_type = 'DISBURSEMENT' AND a.component = 'PRINCIPAL'
      THEN a.amount_paise
    WHEN l.direction = 'LENT' AND t.event_type = 'REPAYMENT'
      AND a.component IN ('PRINCIPAL', 'INTEREST', 'FEE', 'UNALLOCATED_CREDIT')
      THEN a.amount_paise
    -- Cash outflows: lent principal disbursed, borrowed repayments paid
    WHEN l.direction = 'LENT' AND t.event_type = 'DISBURSEMENT' AND a.component = 'PRINCIPAL'
      THEN -a.amount_paise
    WHEN l.direction = 'BORROWED' AND t.event_type = 'REPAYMENT'
      AND a.component IN ('PRINCIPAL', 'INTEREST', 'FEE', 'UNALLOCATED_CREDIT')
      THEN -a.amount_paise
    ELSE 0
  END), 0) AS current_balance_paise
FROM accounts acc
LEFT JOIN transaction_allocations a
  ON a.owner_id = acc.owner_id AND a.account_id = acc.id
LEFT JOIN v_active_transactions t
  ON t.owner_id = a.owner_id AND t.id = a.transaction_id
LEFT JOIN loans l
  ON l.owner_id = a.owner_id AND l.id = a.loan_id
GROUP BY acc.owner_id, acc.id, acc.name, acc.account_type, acc.opening_balance_paise;

-- ---------------------------------------------------------------------------
-- 12. Security: Row-Level Security (strict owner isolation)
-- Set `SELECT set_config('app.current_owner_id', $1, true);` per request/tx.
-- ---------------------------------------------------------------------------
ALTER TABLE people ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE loan_rate_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_checkpoints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS people_owner_isolation ON people;
CREATE POLICY people_owner_isolation ON people
  USING (owner_id = current_setting('app.current_owner_id', true))
  WITH CHECK (owner_id = current_setting('app.current_owner_id', true));

DROP POLICY IF EXISTS accounts_owner_isolation ON accounts;
CREATE POLICY accounts_owner_isolation ON accounts
  USING (owner_id = current_setting('app.current_owner_id', true))
  WITH CHECK (owner_id = current_setting('app.current_owner_id', true));

DROP POLICY IF EXISTS loans_owner_isolation ON loans;
CREATE POLICY loans_owner_isolation ON loans
  USING (owner_id = current_setting('app.current_owner_id', true))
  WITH CHECK (owner_id = current_setting('app.current_owner_id', true));

DROP POLICY IF EXISTS loan_rate_periods_owner_isolation ON loan_rate_periods;
CREATE POLICY loan_rate_periods_owner_isolation ON loan_rate_periods
  USING (owner_id = current_setting('app.current_owner_id', true))
  WITH CHECK (owner_id = current_setting('app.current_owner_id', true));

DROP POLICY IF EXISTS transactions_owner_isolation ON transactions;
CREATE POLICY transactions_owner_isolation ON transactions
  USING (owner_id = current_setting('app.current_owner_id', true))
  WITH CHECK (owner_id = current_setting('app.current_owner_id', true));

DROP POLICY IF EXISTS transaction_allocations_owner_isolation ON transaction_allocations;
CREATE POLICY transaction_allocations_owner_isolation ON transaction_allocations
  USING (owner_id = current_setting('app.current_owner_id', true))
  WITH CHECK (owner_id = current_setting('app.current_owner_id', true));

DROP POLICY IF EXISTS audit_events_owner_isolation ON audit_events;
CREATE POLICY audit_events_owner_isolation ON audit_events
  USING (owner_id = current_setting('app.current_owner_id', true))
  WITH CHECK (owner_id = current_setting('app.current_owner_id', true));

DROP POLICY IF EXISTS sync_checkpoints_owner_isolation ON sync_checkpoints;
CREATE POLICY sync_checkpoints_owner_isolation ON sync_checkpoints
  USING (owner_id = current_setting('app.current_owner_id', true))
  WITH CHECK (owner_id = current_setting('app.current_owner_id', true));
