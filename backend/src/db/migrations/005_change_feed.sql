-- Apply after schema.sql or migration 004, using the table owner.
BEGIN;
LOCK TABLE public.people, public.accounts, public.loans, public.loan_rate_periods,
  public.transactions, public.transaction_allocations IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS public.owner_revisions (
  owner_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE RESTRICT,
  revision bigint NOT NULL CHECK (revision > 0)
);
CREATE TABLE IF NOT EXISTS public.ledger_changes (
  owner_id text NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  revision bigint NOT NULL,
  cursor_id uuid NOT NULL DEFAULT gen_random_uuid(),
  batch_id xid8 NOT NULL DEFAULT pg_current_xact_id(),
  resource text NOT NULL,
  entity_id text NOT NULL,
  payload jsonb,
  PRIMARY KEY (owner_id, revision),
  UNIQUE (owner_id, cursor_id)
);
ALTER TABLE public.owner_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_changes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS feed_read ON public.ledger_changes;
CREATE POLICY feed_read ON public.ledger_changes FOR SELECT
  USING (owner_id = current_setting('app.current_owner_id',true));

-- Never grant this helper to the runtime role. The row lock on the counter
-- is held through commit. Sequences alone would permit out-of-order commits.
CREATE OR REPLACE FUNCTION public.append_ledger_change(resource_name text, body jsonb, removed boolean)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  tenant text := body->>'owner_id';
  entity text := body->>'id';
  next_revision bigint;
  field text;
BEGIN
  INSERT INTO public.owner_revisions AS r (owner_id,revision) VALUES (tenant,1)
    ON CONFLICT(owner_id) DO UPDATE SET revision=r.revision+1 RETURNING revision INTO next_revision;
  IF removed OR body->>'deleted_at_utc' IS NOT NULL THEN
    body := NULL;
  ELSE
    body := body - 'owner_id' - 'idempotency_key';
    FOREACH field IN ARRAY ARRAY['opening_balance_paise','agreed_principal_paise','amount_paise',
        'total_amount_paise','rate_ppm','version'] LOOP
      IF body ? field THEN
        body := jsonb_set(body,ARRAY[field],to_jsonb(body->>field));
      END IF;
    END LOOP;
  END IF;
  INSERT INTO public.ledger_changes(owner_id,revision,resource,entity_id,payload)
    VALUES (tenant,next_revision,resource_name,entity,body);
END $$;
REVOKE ALL ON FUNCTION public.append_ledger_change(text,jsonb,boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.capture_ledger_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD.owner_id,OLD.id) IS DISTINCT FROM (NEW.owner_id,NEW.id) THEN
    RAISE EXCEPTION 'Ledger identity cannot change';
  END IF;
  -- Cleanup of a previously hidden row must not emit another tombstone.
  IF TG_OP <> 'INSERT' AND to_jsonb(OLD)->>'deleted_at_utc' IS NOT NULL
     AND (TG_OP='DELETE' OR to_jsonb(NEW)->>'deleted_at_utc' IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  IF TG_OP='DELETE' THEN
    PERFORM public.append_ledger_change(TG_TABLE_NAME,to_jsonb(OLD),true);
  ELSIF TG_OP='INSERT' OR NEW IS DISTINCT FROM OLD THEN
    PERFORM public.append_ledger_change(TG_TABLE_NAME,to_jsonb(NEW),false);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.capture_ledger_change() FROM PUBLIC;

DO $$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['people','accounts','loans','loan_rate_periods',
      'transactions','transaction_allocations'] LOOP
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = format('public.%I',relation_name)::regclass
                   AND tgname='ledger_change') THEN
      EXECUTE format('SELECT public.append_ledger_change(%L,to_jsonb(t),false)
        FROM public.%I t ORDER BY owner_id,id',relation_name,relation_name);
      EXECUTE format('CREATE TRIGGER ledger_change AFTER INSERT OR UPDATE OR DELETE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.capture_ledger_change()',relation_name);
    END IF;
  END LOOP;
END $$;
COMMIT;
