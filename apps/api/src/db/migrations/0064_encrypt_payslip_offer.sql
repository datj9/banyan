-- HR-42 Phase 3: encrypt payslip totals + payslip line amounts + offer
-- compensation at rest. Plaintext numeric columns are replaced with opaque
-- ciphertext text columns plus a per-row key_id (same pattern as
-- employee_payroll_profiles.base_salary_encrypted / key_id).
--
-- No SQL aggregation reads these columns: pay_runs.totals is computed in app
-- code from in-memory decrypted values, and every gross/net/amount sum happens
-- in TypeScript after decrypt. Encrypting therefore breaks no SUM()/AVG().
--
-- App is pre-prod on a dev DB and payslips are fully rebuilt on every
-- recalculate, so dropping the plaintext columns (rather than dual-writing
-- through a transition) is safe and keeps the model simple.

-- ─── payslips: encrypt gross / total_deductions / total_employer_cost / net_pay
-- Existing generated payslip rows cannot be safely encrypted in a SQL-only
-- Drizzle migration because ciphertext is produced by the app crypto provider.
-- Payroll can regenerate payslips from pay runs, so clear generated rows before
-- replacing plaintext amount columns with NOT NULL encrypted columns.
DELETE FROM "payslip_lines";
--> statement-breakpoint
DELETE FROM "payslips";
--> statement-breakpoint
ALTER TABLE "payslips" DROP COLUMN IF EXISTS "gross";
--> statement-breakpoint
ALTER TABLE "payslips" DROP COLUMN IF EXISTS "total_deductions";
--> statement-breakpoint
ALTER TABLE "payslips" DROP COLUMN IF EXISTS "total_employer_cost";
--> statement-breakpoint
ALTER TABLE "payslips" DROP COLUMN IF EXISTS "net_pay";
--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "gross_encrypted" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "total_deductions_encrypted" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "total_employer_cost_encrypted" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "net_pay_encrypted" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "key_id" text NOT NULL;
--> statement-breakpoint

-- ─── payslip_lines: encrypt amount + inputs_snapshot (salary-derived cleartext)
-- inputs_snapshot captures the resolved formula-variable values feeding each
-- line (e.g. gross, base-salary-derived figures) — salary PII — so it is
-- encrypted alongside amount under the same per-line key_id.
ALTER TABLE "payslip_lines" DROP COLUMN IF EXISTS "amount";
--> statement-breakpoint
ALTER TABLE "payslip_lines" DROP COLUMN IF EXISTS "inputs_snapshot";
--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD COLUMN "amount_encrypted" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD COLUMN "inputs_snapshot_encrypted" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD COLUMN "key_id" text NOT NULL;
--> statement-breakpoint

-- ─── offers: encrypt salary_amount / bonus_amount
ALTER TABLE "offers" DROP COLUMN IF EXISTS "salary_amount";
--> statement-breakpoint
ALTER TABLE "offers" DROP COLUMN IF EXISTS "bonus_amount";
--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "salary_amount_encrypted" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "bonus_amount_encrypted" text;
--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "key_id" text NOT NULL;
