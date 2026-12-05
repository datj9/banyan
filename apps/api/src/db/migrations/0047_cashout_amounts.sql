ALTER TABLE "reimbursement_claims" ADD COLUMN "cashout_amount" numeric(14, 4);
ALTER TABLE "reimbursement_claims" ADD COLUMN "cashout_currency" text;
ALTER TABLE "business_travel_requests" ADD COLUMN "cashout_amount" numeric(14, 4);
ALTER TABLE "business_travel_requests" ADD COLUMN "cashout_currency" text;
