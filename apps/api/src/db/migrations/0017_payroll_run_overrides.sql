-- Per-run, per-employee inputs (working days override) and per-run ad-hoc
-- adjustments (one-off bonuses / deductions attached to a single run).
--
-- Reversible:
--   DROP TABLE "pay_run_adjustments";
--   DROP TABLE "pay_run_employee_inputs";

CREATE TABLE IF NOT EXISTS "pay_run_employee_inputs" (
  "pay_run_id"             uuid NOT NULL REFERENCES "pay_runs"("id") ON DELETE CASCADE,
  "employee_id"            uuid NOT NULL REFERENCES "employees"("id") ON DELETE CASCADE,
  "working_days"           numeric(6, 2) NOT NULL,
  "standard_working_days"  numeric(6, 2) NOT NULL,
  "overridden"             boolean NOT NULL DEFAULT false,
  "updated_at"             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("pay_run_id", "employee_id")
);

CREATE INDEX IF NOT EXISTS "pay_run_employee_inputs_run_idx"
  ON "pay_run_employee_inputs" ("pay_run_id");

CREATE TABLE IF NOT EXISTS "pay_run_adjustments" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "pay_run_id"  uuid NOT NULL REFERENCES "pay_runs"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "employees"("id") ON DELETE CASCADE,
  "label"       text NOT NULL,
  "kind"        text NOT NULL CHECK (kind IN ('earning', 'deduction')),
  "amount"      numeric(18, 2) NOT NULL,
  "note"        text,
  "created_by"  uuid NOT NULL,
  "created_at"  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "pay_run_adjustments_run_idx"
  ON "pay_run_adjustments" ("pay_run_id");

CREATE INDEX IF NOT EXISTS "pay_run_adjustments_employee_idx"
  ON "pay_run_adjustments" ("pay_run_id", "employee_id");
