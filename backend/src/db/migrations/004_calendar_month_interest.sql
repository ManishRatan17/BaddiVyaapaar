-- Existing loans keep their original day count and rate period.
BEGIN;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS calendar_month_proration BOOLEAN NOT NULL DEFAULT FALSE;
COMMIT;
