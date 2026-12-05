-- Rename cashout_* columns to payout_* across all tables
ALTER TABLE "reimbursement_claims" RENAME COLUMN "cashout_amount" TO "payout_amount";
ALTER TABLE "reimbursement_claims" RENAME COLUMN "cashout_currency" TO "payout_currency";
ALTER TABLE "business_travel_requests" RENAME COLUMN "cashout_amount" TO "payout_amount";
ALTER TABLE "business_travel_requests" RENAME COLUMN "cashout_currency" TO "payout_currency";
ALTER TABLE "employees" RENAME COLUMN "default_cashout_currency" TO "default_payout_currency";