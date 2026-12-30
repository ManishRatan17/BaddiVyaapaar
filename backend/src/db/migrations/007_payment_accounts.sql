BEGIN;
-- Keep every existing account and allocation. Elect one posting target per type.
LOCK TABLE public.users, public.accounts IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS payment_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS one_payment_default
  ON public.accounts(owner_id,account_type) WHERE payment_default;

WITH preferred AS (
  SELECT DISTINCT ON (owner_id,account_type) owner_id,id
  FROM public.accounts
  WHERE account_type IN ('CASH','BANK','UPI') AND NOT archived AND deleted_at_utc IS NULL
  ORDER BY owner_id,account_type,payment_default DESC,created_at_utc,id
)
UPDATE public.accounts a SET payment_default=true FROM preferred p
WHERE (p.owner_id,p.id)=(a.owner_id,a.id) AND NOT a.payment_default;

INSERT INTO public.accounts(owner_id,id,name,account_type,payment_default)
SELECT u.id,gen_random_uuid()::text,m.label,m.kind,true
FROM public.users u CROSS JOIN (VALUES ('CASH','Cash'),('BANK','Bank'),('UPI','UPI')) AS m(kind,label)
WHERE NOT EXISTS (SELECT FROM public.accounts a WHERE a.owner_id=u.id AND a.account_type=m.kind AND a.payment_default);

CREATE OR REPLACE FUNCTION public.provision_payment_accounts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO public.accounts(owner_id,id,name,account_type,payment_default)
    VALUES (NEW.id,gen_random_uuid()::text,'Cash','CASH',true),
           (NEW.id,gen_random_uuid()::text,'Bank','BANK',true),
           (NEW.id,gen_random_uuid()::text,'UPI','UPI',true);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.provision_payment_accounts() FROM PUBLIC;
CREATE OR REPLACE TRIGGER provision_payment_accounts AFTER INSERT ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.provision_payment_accounts();

-- Only infer a missing historical account when the transaction recorded a method.
-- Do not mutate the immutable ledger or guess an unknown method.
CREATE OR REPLACE VIEW public.v_cash_movements WITH (security_invoker=true) AS
SELECT a.owner_id,coalesce(a.account_id,d.id) AS account_id,a.transaction_id,a.component,
       a.amount_paise,t.payment_method,
       (l.direction='LENT')=(t.event_type='REPAYMENT') AS incoming
FROM public.transaction_allocations a
JOIN public.v_active_transactions t ON (t.owner_id,t.id)=(a.owner_id,a.transaction_id)
JOIN public.loans l ON (l.owner_id,l.id)=(a.owner_id,a.loan_id)
LEFT JOIN public.accounts d ON a.account_id IS NULL AND d.owner_id=a.owner_id AND d.payment_default
  AND d.account_type=CASE WHEN t.payment_method='CHEQUE' THEN 'BANK' ELSE t.payment_method END
WHERE t.event_type='REPAYMENT' OR (t.event_type='DISBURSEMENT' AND a.component='PRINCIPAL');

CREATE OR REPLACE VIEW public.v_account_balances WITH (security_invoker=true) AS
SELECT acc.owner_id,acc.id AS account_id,acc.name,acc.account_type,acc.opening_balance_paise,
       acc.opening_balance_paise+coalesce(sum(CASE WHEN m.incoming THEN m.amount_paise::numeric
        ELSE -m.amount_paise::numeric END),0) AS current_balance_paise
FROM public.accounts acc LEFT JOIN public.v_cash_movements m
  ON (m.owner_id,m.account_id)=(acc.owner_id,acc.id)
GROUP BY acc.owner_id,acc.id;
CREATE INDEX IF NOT EXISTS tx_owner_method_date ON public.transactions(owner_id,payment_method,effective_date);
COMMIT;
