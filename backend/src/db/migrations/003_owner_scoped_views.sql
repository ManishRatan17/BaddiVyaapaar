-- PostgreSQL 15+. Run after 002. Callers need SELECT on underlying tables
-- and must use a non-owner role without BYPASSRLS or superuser privileges.
BEGIN;
ALTER VIEW v_active_transactions SET (security_invoker = true);
ALTER VIEW v_loan_cash_summary SET (security_invoker = true);
ALTER VIEW v_monthly_cash_flow SET (security_invoker = true);
ALTER VIEW v_account_balances SET (security_invoker = true);
COMMIT;
