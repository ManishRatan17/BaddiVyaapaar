GRANT USAGE ON SCHEMA public TO ledger_runtime;
GRANT SELECT(id,email,password_hash,deleted_at_utc), INSERT(id,email,password_hash) ON users TO ledger_runtime;
GRANT SELECT,INSERT,UPDATE(revoked_at) ON auth_sessions TO ledger_runtime;
GRANT SELECT,INSERT,UPDATE(consumed_at) ON refresh_tokens TO ledger_runtime;
GRANT SELECT ON v_active_transactions,v_account_balances,ledger_changes TO ledger_runtime;
GRANT SELECT,INSERT ON people,accounts,loans,loan_rate_periods,transactions,transaction_allocations,audit_events TO ledger_runtime;
GRANT UPDATE(version) ON people,accounts TO ledger_runtime;
GRANT UPDATE(version,status,updated_at_utc) ON loans TO ledger_runtime;
