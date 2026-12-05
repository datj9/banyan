-- Country-scoped leave policies. The existing single-row 'global' policy
-- stays as the fallback when an employee's country has no override; HR can
-- now layer per-country rows on top.
--
-- Reversible:
--   ALTER TABLE leave_policies DROP CONSTRAINT IF EXISTS leave_policies_country_fk;
--   ALTER TABLE leave_policies DROP CONSTRAINT IF EXISTS leave_policies_scope_country_check;
--   DROP INDEX IF EXISTS leave_policies_country_unique;
--   DROP INDEX IF EXISTS leave_policies_global_unique;
--   ALTER TABLE leave_policies DROP COLUMN IF EXISTS country_code;
--   CREATE UNIQUE INDEX leave_policies_scope_unique ON leave_policies (scope);

ALTER TABLE "leave_policies"
  ADD COLUMN IF NOT EXISTS "country_code" text;

DO $$ BEGIN
  ALTER TABLE "leave_policies"
    ADD CONSTRAINT "leave_policies_country_fk"
    FOREIGN KEY ("country_code") REFERENCES "countries"("code")
    ON UPDATE CASCADE ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "leave_policies"
    ADD CONSTRAINT "leave_policies_scope_country_check" CHECK (
      (scope = 'global' AND country_code IS NULL)
      OR (scope = 'country' AND country_code IS NOT NULL)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DROP INDEX IF EXISTS "leave_policies_scope_unique";

CREATE UNIQUE INDEX IF NOT EXISTS "leave_policies_global_unique"
  ON "leave_policies" ((scope))
  WHERE scope = 'global';

CREATE UNIQUE INDEX IF NOT EXISTS "leave_policies_country_unique"
  ON "leave_policies" ("country_code")
  WHERE scope = 'country';
