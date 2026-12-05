-- Migration 0009: payroll module foundation
--   * countries, payroll_constants, tax_brackets, payroll_components
--   * employee_payroll_profiles (encrypted base salary lives here, separate
--     from the legacy salary_components blob)
--   * pay_runs, payslips, payslip_lines (payslip_lines snapshot the formula
--     AST so payslips remain reproducible if formulas later change)
--   * employees.country_code (FK to countries)
--   * Seeds the two MVP countries (ID, VN) so other lanes' inserts succeed.

CREATE TABLE "countries" (
  "code"              text PRIMARY KEY,
  "name"              text NOT NULL,
  "currency"          text NOT NULL,
  "fiscal_year_start" text NOT NULL DEFAULT '01-01',
  "active"            boolean NOT NULL DEFAULT true,
  "created_at"        timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at"        timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO "countries" ("code", "name", "currency", "fiscal_year_start") VALUES
  ('ID', 'Indonesia', 'IDR', '01-01'),
  ('VN', 'Vietnam',   'VND', '01-01')
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
CREATE TABLE "payroll_constants" (
  "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "country_code"   text NOT NULL REFERENCES "countries"("code") ON UPDATE CASCADE,
  "key"            text NOT NULL,
  "value"          numeric(18,4) NOT NULL,
  "effective_from" date NOT NULL,
  "note"           text,
  "created_at"     timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "payroll_constants_unique" UNIQUE ("country_code", "key", "effective_from")
);
--> statement-breakpoint
CREATE INDEX "payroll_constants_country_key_idx" ON "payroll_constants" ("country_code", "key");
--> statement-breakpoint
CREATE TABLE "tax_brackets" (
  "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "code"           text NOT NULL,
  "country_code"   text NOT NULL REFERENCES "countries"("code") ON UPDATE CASCADE,
  "kind"           text NOT NULL,
  "effective_from" date NOT NULL,
  "rows"           jsonb NOT NULL,
  "created_at"     timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "tax_brackets_unique" UNIQUE ("code", "effective_from")
);
--> statement-breakpoint
CREATE INDEX "tax_brackets_country_idx" ON "tax_brackets" ("country_code");
--> statement-breakpoint
CREATE TABLE "payroll_components" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "country_code"  text NOT NULL REFERENCES "countries"("code") ON UPDATE CASCADE,
  "code"          text NOT NULL,
  "name"          text NOT NULL,
  "kind"          text NOT NULL,
  "formula"       jsonb NOT NULL,
  "display_order" integer NOT NULL DEFAULT 0,
  "active"        boolean NOT NULL DEFAULT true,
  "created_at"    timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at"    timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "payroll_components_unique" UNIQUE ("country_code", "code")
);
--> statement-breakpoint
ALTER TABLE "employees"
  ADD COLUMN "country_code" text REFERENCES "countries"("code") ON UPDATE CASCADE;
--> statement-breakpoint
UPDATE "employees" SET "country_code" = 'ID' WHERE "country_code" IS NULL;
--> statement-breakpoint
ALTER TABLE "employees" ALTER COLUMN "country_code" SET NOT NULL;
--> statement-breakpoint
CREATE TABLE "employee_payroll_profiles" (
  "employee_id"            uuid PRIMARY KEY REFERENCES "employees"("id") ON DELETE CASCADE,
  "country_code"           text NOT NULL REFERENCES "countries"("code") ON UPDATE CASCADE,
  "base_salary_encrypted"  text NOT NULL,
  "key_id"                 text NOT NULL,
  "ptkp_status"            text NOT NULL DEFAULT 'TK/0',
  "dependents"             integer NOT NULL DEFAULT 0,
  "region_code"            text NOT NULL DEFAULT '',
  "bank_name"              text,
  "bank_account_encrypted" text,
  "tax_id_encrypted"       text,
  "created_at"             timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at"             timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "pay_runs" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "country_code"  text NOT NULL REFERENCES "countries"("code"),
  "period"        text NOT NULL,
  "status"        text NOT NULL DEFAULT 'draft',
  "totals"        jsonb,
  "created_by"    uuid NOT NULL,
  "calculated_at" timestamp with time zone,
  "released_at"   timestamp with time zone,
  "released_by"   uuid,
  "posted_at"     timestamp with time zone,
  "created_at"    timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "pay_runs_unique" UNIQUE ("country_code", "period")
);
--> statement-breakpoint
CREATE TABLE "payslips" (
  "id"                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "pay_run_id"           uuid NOT NULL REFERENCES "pay_runs"("id") ON DELETE CASCADE,
  "employee_id"          uuid NOT NULL REFERENCES "employees"("id"),
  "currency"             text NOT NULL,
  "gross"                numeric(18,2) NOT NULL,
  "total_deductions"     numeric(18,2) NOT NULL,
  "total_employer_cost"  numeric(18,2) NOT NULL,
  "net_pay"              numeric(18,2) NOT NULL,
  "created_at"           timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "payslips_unique" UNIQUE ("pay_run_id", "employee_id")
);
--> statement-breakpoint
CREATE TABLE "payslip_lines" (
  "id"               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "payslip_id"       uuid NOT NULL REFERENCES "payslips"("id") ON DELETE CASCADE,
  "component_code"   text NOT NULL,
  "kind"             text NOT NULL,
  "amount"           numeric(18,2) NOT NULL,
  "formula_snapshot" jsonb NOT NULL,
  "inputs_snapshot"  jsonb NOT NULL,
  "display_order"    integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX "payslip_lines_payslip_idx" ON "payslip_lines" ("payslip_id");
