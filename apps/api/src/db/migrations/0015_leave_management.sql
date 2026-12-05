-- Leave management: configurable accrual policy + per-employee snapshots
-- + probation gating.
--
-- Probation is country-scoped: each country has a default probation length;
-- each employee carries an absolute probation_end_date (NULL = grandfathered,
-- treated as already-passed).

ALTER TABLE "countries"
  ADD COLUMN IF NOT EXISTS "default_probation_days" integer NOT NULL DEFAULT 90;

ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "probation_end_date" timestamptz;

-- Backfill probation_end_date for existing rows where status='probation'.
-- For permanent/contract employees, leave NULL — they're already past probation.
UPDATE "employees"
SET "probation_end_date" = "join_date" + (
  SELECT (default_probation_days || ' days')::interval
  FROM "countries"
  WHERE "countries"."code" = "employees"."country_code"
)
WHERE "probation_end_date" IS NULL
  AND "employment_status" = 'probation';

-- Single-row global policy (we enforce single-row at app layer; cleaner than
-- a singleton constraint and lets future per-country policies slot in via FK).
CREATE TABLE IF NOT EXISTS "leave_policies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "scope" text NOT NULL DEFAULT 'global',
  "base_annual_quota" numeric(5, 1) NOT NULL DEFAULT 14,
  "accrual_day" integer NOT NULL DEFAULT 15,
  "carry_cap" numeric(5, 1) NOT NULL DEFAULT 28,
  "tenure_milestones" jsonb NOT NULL DEFAULT '[{"years":5,"bonus":1},{"years":10,"bonus":1},{"years":15,"bonus":1},{"years":20,"bonus":1}]'::jsonb,
  "special_quotas" jsonb NOT NULL DEFAULT '{"sick_doc":2,"sick":1,"marriage":3,"bereave":2,"maternity":90,"paternity":2,"hajj":40}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "leave_policies_accrual_day_chk" CHECK ("accrual_day" BETWEEN 1 AND 28),
  CONSTRAINT "leave_policies_quota_chk" CHECK ("base_annual_quota" > 0),
  CONSTRAINT "leave_policies_carry_chk" CHECK ("carry_cap" >= "base_annual_quota")
);

CREATE UNIQUE INDEX IF NOT EXISTS "leave_policies_scope_unique"
  ON "leave_policies" ("scope");

INSERT INTO "leave_policies" ("scope") VALUES ('global')
ON CONFLICT ("scope") DO NOTHING;

-- Per-(employee, year, leave_type) balance snapshot. Source of truth for the
-- /leave/balances UI. Re-populated by the accrual cron (idempotent).
CREATE TABLE IF NOT EXISTS "leave_balances" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "employee_id" uuid NOT NULL REFERENCES "employees"("id") ON DELETE CASCADE,
  "year" integer NOT NULL,
  "leave_type" text NOT NULL,
  "accrued" numeric(6, 1) NOT NULL DEFAULT 0,
  "used" numeric(6, 1) NOT NULL DEFAULT 0,
  "carried_in" numeric(6, 1) NOT NULL DEFAULT 0,
  "synced_at" timestamptz NOT NULL DEFAULT now(),
  "synced_as_of" date NOT NULL,
  CONSTRAINT "leave_balances_year_chk" CHECK ("year" BETWEEN 2000 AND 2100),
  CONSTRAINT "leave_balances_used_chk" CHECK ("used" >= 0),
  CONSTRAINT "leave_balances_accrued_chk" CHECK ("accrued" >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "leave_balances_employee_year_type_unique"
  ON "leave_balances" ("employee_id", "year", "leave_type");

CREATE INDEX IF NOT EXISTS "leave_balances_employee_idx"
  ON "leave_balances" ("employee_id");

-- Append-only audit ledger. Idempotent on (employee, period, kind) so reruns
-- of the cron heal silently — same key won't re-insert.
CREATE TABLE IF NOT EXISTS "leave_accrual_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "employee_id" uuid NOT NULL REFERENCES "employees"("id") ON DELETE CASCADE,
  "period" text NOT NULL,
  "kind" text NOT NULL,
  "as_of" date NOT NULL,
  "accrued_total" numeric(6, 1) NOT NULL,
  "delta" numeric(6, 1) NOT NULL,
  "details" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "leave_accrual_events_unique"
  ON "leave_accrual_events" ("employee_id", "period", "kind");

CREATE INDEX IF NOT EXISTS "leave_accrual_events_employee_idx"
  ON "leave_accrual_events" ("employee_id", "period");
