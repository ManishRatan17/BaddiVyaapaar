-- Migration 002: Harden PostgreSQL ledger schema (non-destructive upgrade from v1)
-- Safe to run on an existing v1 database containing people, loans, loan_rate_periods,
-- transactions, and transaction_allocations.

BEGIN;

-- 1. Users: sensitive auth metadata + soft delete
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password_hash TEXT,
  ADD COLUMN IF NOT EXISTS deleted_at_utc TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 2. Replace ON DELETE CASCADE -> ON DELETE RESTRICT on financial tables
ALTER TABLE people DROP CONSTRAINT IF EXISTS people_owner_id_fkey;
ALTER TABLE people
  ADD CONSTRAINT people_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE loans DROP CONSTRAINT IF EXISTS loans_owner_id_fkey;
ALTER TABLE loans
  ADD CONSTRAINT loans_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE loan_rate_periods DROP CONSTRAINT IF EXISTS loan_rate_periods_owner_id_fkey;
ALTER TABLE loan_rate_periods
  ADD CONSTRAINT loan_rate_periods_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_owner_id_fkey;
ALTER TABLE transactions
  ADD CONSTRAINT transactions_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE transaction_allocations DROP CONSTRAINT IF EXISTS transaction_allocations_owner_id_fkey;
ALTER TABLE transaction_allocations
  ADD CONSTRAINT transaction_allocations_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT;

-- 3. Soft deletion + version tracking for conflict-safe sync
ALTER TABLE people
  ADD COLUMN IF NOT EXISTS deleted_at_utc TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE loans
  ADD COLUMN IF NOT EXISTS deleted_at_utc TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE loans DROP CONSTRAINT IF EXISTS chk_loans_maturity_gte_start;
ALTER TABLE loans
  ADD CONSTRAINT chk_loans_maturity_gte_start
  CHECK (maturity_date IS NULL OR maturity_date >= start_date);

-- 4. Accounts table (cash, bank, UPI, wallet)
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

ALTER TABLE transaction_allocations DROP CONSTRAINT IF EXISTS transaction_allocations_account_fk;
ALTER TABLE transaction_allocations
  ADD CONSTRAINT transaction_allocations_account_fk
  FOREIGN KEY (owner_id, account_id) REFERENCES accounts(owner_id, id) ON DELETE RESTRICT;

-- 5. Prevent duplicate interest rate periods for same loan + effective date
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_rate_period_owner_loan_date'
  ) THEN
    ALTER TABLE loan_rate_periods
      ADD CONSTRAINT uq_rate_period_owner_loan_date
      UNIQUE (owner_id, loan_id, effective_from);
  END IF;
END $$;

-- 6. Transaction totals + backfill from existing allocations
-- Only v1 needs a backfill. Rewriting existing totals on replay would queue
-- deferred triggers before ALTER TABLE and could mask inconsistent history.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid = 'transactions'::regclass
      AND attname = 'total_amount_paise' AND NOT attisdropped
  ) THEN
    ALTER TABLE transactions ADD COLUMN total_amount_paise BIGINT NOT NULL DEFAULT 0;
    UPDATE transactions t
    SET total_amount_paise = sub.alloc_sum
    FROM (
      SELECT owner_id, transaction_id, SUM(amount_paise) AS alloc_sum
      FROM transaction_allocations
      GROUP BY owner_id, transaction_id
    ) sub
    WHERE t.owner_id = sub.owner_id
      AND t.id = sub.transaction_id
      AND t.event_type <> 'REVERSAL';
  END IF;
END $$;

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS chk_tx_total_nonnegative;
ALTER TABLE transactions
  ADD CONSTRAINT chk_tx_total_nonnegative CHECK (total_amount_paise >= 0);

-- 7. Reversal FK integrity + no self-reversal + prevent duplicate reversals
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_reverses_fk;
ALTER TABLE transactions
  ADD CONSTRAINT transactions_reverses_fk
  FOREIGN KEY (owner_id, reverses_event_id)
  REFERENCES transactions(owner_id, id) ON DELETE RESTRICT;

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS chk_tx_no_self_reversal;
ALTER TABLE transactions
  ADD CONSTRAINT chk_tx_no_self_reversal
  CHECK (reverses_event_id IS NULL OR reverses_event_id <> id);

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS chk_tx_reversal_consistency;
ALTER TABLE transactions
  ADD CONSTRAINT chk_tx_reversal_consistency
  CHECK (
    (event_type = 'REVERSAL' AND reverses_event_id IS NOT NULL AND total_amount_paise = 0)
    OR (event_type <> 'REVERSAL' AND reverses_event_id IS NULL)
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_unique_reversal
  ON transactions(owner_id, reverses_event_id)
  WHERE reverses_event_id IS NOT NULL;

-- 8. Deferrable allocation-sum verification trigger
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

-- 9. Audit events & sync checkpoints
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

-- 10. Performance indexes
CREATE INDEX IF NOT EXISTS idx_people_owner_active_name
  ON people(owner_id, name)
  WHERE archived = FALSE AND deleted_at_utc IS NULL;
CREATE INDEX IF NOT EXISTS idx_accounts_owner_updated
  ON accounts(owner_id, updated_at_utc);
CREATE INDEX IF NOT EXISTS idx_loans_owner_person
  ON loans(owner_id, person_id);
CREATE INDEX IF NOT EXISTS idx_loans_owner_direction_status
  ON loans(owner_id, direction, status)
  WHERE deleted_at_utc IS NULL;
CREATE INDEX IF NOT EXISTS idx_rate_periods_owner_loan_date
  ON loan_rate_periods(owner_id, loan_id, effective_from);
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

-- 11. Reporting views (strictly exclude reversed transactions)
CREATE OR REPLACE VIEW v_active_transactions AS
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

CREATE OR REPLACE VIEW v_loan_cash_summary AS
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

CREATE OR REPLACE VIEW v_monthly_cash_flow AS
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

CREATE OR REPLACE VIEW v_account_balances AS
SELECT
  acc.owner_id,
  acc.id AS account_id,
  acc.name,
  acc.account_type,
  acc.opening_balance_paise,
  acc.opening_balance_paise + COALESCE(SUM(CASE
    WHEN l.direction = 'BORROWED' AND t.event_type = 'DISBURSEMENT' AND a.component = 'PRINCIPAL'
      THEN a.amount_paise
    WHEN l.direction = 'LENT' AND t.event_type = 'REPAYMENT'
      AND a.component IN ('PRINCIPAL', 'INTEREST', 'FEE', 'UNALLOCATED_CREDIT')
      THEN a.amount_paise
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

-- 12. Row-Level Security (tenant isolation)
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

COMMIT;
