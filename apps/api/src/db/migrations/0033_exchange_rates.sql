-- exchange_rates: admin-managed FX table for IDR/USD/VND conversions (HR-13).
-- Note: if the holidays agent (HR-9) adds 0031_public_holidays when rebasing,
-- rename this file to 0032_exchange_rates.sql and update the journal entry.

CREATE TABLE IF NOT EXISTS "exchange_rates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "from_currency" text NOT NULL,
  "to_currency" text NOT NULL,
  "rate" numeric(18, 8) NOT NULL,
  "effective_date" date NOT NULL,
  "source" text NOT NULL DEFAULT 'manual',
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE UNIQUE INDEX "exchange_rates_pair_date_unique"
  ON "exchange_rates" ("from_currency", "to_currency", "effective_date");

CREATE INDEX "exchange_rates_lookup_idx"
  ON "exchange_rates" ("from_currency", "to_currency", "effective_date" DESC);

-- Back-fill reimbursement_claims with original_currency / original_amount.
-- The old amountIdr column semantically holds the amount in `currency`
-- (see schema comment: "semantically the amount in `currency`").

ALTER TABLE "reimbursement_claims"
  ADD COLUMN IF NOT EXISTS "original_currency" text,
  ADD COLUMN IF NOT EXISTS "original_amount" numeric(14, 2),
  ADD COLUMN IF NOT EXISTS "converted_currency" text,
  ADD COLUMN IF NOT EXISTS "converted_amount" numeric(14, 2),
  ADD COLUMN IF NOT EXISTS "exchange_rate_id" uuid REFERENCES "exchange_rates"("id") ON DELETE SET NULL;

-- Back-fill: original = same as the submitted amount/currency.
-- For same-currency (no conversion) rows converted = original.
UPDATE "reimbursement_claims"
  SET
    "original_currency"  = COALESCE("currency", 'IDR'),
    "original_amount"    = "amount_idr",
    "converted_currency" = COALESCE("currency", 'IDR'),
    "converted_amount"   = "amount_idr"
  WHERE "original_currency" IS NULL;

-- Make original columns NOT NULL now that back-fill is done.
ALTER TABLE "reimbursement_claims"
  ALTER COLUMN "original_currency" SET NOT NULL,
  ALTER COLUMN "original_amount"   SET NOT NULL;
