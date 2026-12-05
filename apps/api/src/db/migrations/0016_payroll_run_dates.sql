-- Add explicit start_date / end_date to pay_runs.
-- Nullable for back-compat; for existing rows we backfill from the period's
-- 1st and last calendar day so reports stay coherent.
-- Reversible:
--   ALTER TABLE "pay_runs" DROP COLUMN "start_date", DROP COLUMN "end_date";

ALTER TABLE "pay_runs"
  ADD COLUMN IF NOT EXISTS "start_date" date,
  ADD COLUMN IF NOT EXISTS "end_date" date;

-- Backfill: period is 'YYYY-MM'.
UPDATE "pay_runs"
SET
  "start_date" = (period || '-01')::date,
  "end_date"   = ((period || '-01')::date + interval '1 month' - interval '1 day')::date
WHERE "start_date" IS NULL OR "end_date" IS NULL;
