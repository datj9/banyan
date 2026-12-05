-- OCR-extracted fields for reimbursement claims.
ALTER TABLE "reimbursement_claims"
  ADD COLUMN IF NOT EXISTS "vendor" text,
  ADD COLUMN IF NOT EXISTS "claim_date" date,
  ADD COLUMN IF NOT EXISTS "raw_ocr_text" text,
  ADD COLUMN IF NOT EXISTS "ocr_confidence" numeric(4, 3),
  ADD COLUMN IF NOT EXISTS "ocr_source" text,
  ADD COLUMN IF NOT EXISTS "requires_review" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "month" text;

-- Backfill the denormalized month column from existing submitted_at.
UPDATE "reimbursement_claims"
SET "month" = to_char("submitted_at", 'YYYY-MM')
WHERE "month" IS NULL;

CREATE INDEX IF NOT EXISTS "reimbursement_claims_month_status_idx"
  ON "reimbursement_claims" ("month", "status");

CREATE INDEX IF NOT EXISTS "reimbursement_claims_employee_month_idx"
  ON "reimbursement_claims" ("employee_id", "month");

-- AI-generated reports.
CREATE TABLE IF NOT EXISTS "generated_reports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "type" text NOT NULL,
  "month" text NOT NULL,
  "employee_id" uuid REFERENCES "employees"("id") ON DELETE SET NULL,
  "file_url" text,
  "summary_text" text,
  "status" text NOT NULL DEFAULT 'processing',
  "metadata" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "generated_reports_month_type_idx"
  ON "generated_reports" ("month", "type");
