-- Add 'finance' to the role enum (idempotent).
-- reimbursement_claims.status and workflow_decisions.decision are text columns,
-- so no DDL is needed for the new values (draft, change_requested, paid, resubmitted).

DO $$ BEGIN
  ALTER TYPE "role" ADD VALUE 'finance';
EXCEPTION WHEN duplicate_object THEN null;
END $$;
