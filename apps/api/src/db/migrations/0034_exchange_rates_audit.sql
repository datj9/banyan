-- HR-13 review fixes: add updated_at to exchange_rates for upsert tracking,
-- and add CHECK (original_amount > 0) to reimbursement_claims for back-fill safety.

ALTER TABLE "exchange_rates"
  ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone NOT NULL DEFAULT now();

-- Back-fill updated_at from created_at for existing rows.
UPDATE "exchange_rates"
  SET "updated_at" = "created_at"
  WHERE "updated_at" = now() AND "created_at" < now();

-- Safety constraint: original_amount must be positive (no zero-value claims).
-- Use a named constraint so it can be dropped/modified by a future migration.
ALTER TABLE "reimbursement_claims"
  ADD CONSTRAINT "reimbursement_claims_original_amount_positive"
  CHECK ("original_amount" > 0);
