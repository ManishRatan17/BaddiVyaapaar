BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_canonical ON public.users(lower(btrim(email)));
CREATE TABLE IF NOT EXISTS public.auth_sessions (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS auth_owner ON public.auth_sessions(owner_id,expires_at);
CREATE TABLE IF NOT EXISTS public.refresh_tokens (
  digest text PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES public.auth_sessions(id) ON DELETE RESTRICT,
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS refresh_session ON public.refresh_tokens(session_id);
COMMIT;
