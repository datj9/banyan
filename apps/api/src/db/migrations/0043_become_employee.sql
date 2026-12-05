-- HR-18 slice 6: become-an-employee wizard support. Adds 'draft' employment
-- status + employees.candidate_id link with a partial unique index so one
-- candidate maps to at most one employee.

ALTER TYPE "employment_status" ADD VALUE IF NOT EXISTS 'draft';

ALTER TABLE "employees" ADD COLUMN "candidate_id" uuid;

ALTER TABLE "employees" ADD CONSTRAINT "employees_candidate_id_candidates_id_fk"
  FOREIGN KEY ("candidate_id") REFERENCES "public"."candidates"("id") ON DELETE set null ON UPDATE no action;

-- Partial unique: ignore NULL candidate_id rows (legacy employees) but block
-- a second employee row from claiming the same candidate.
CREATE UNIQUE INDEX IF NOT EXISTS "employees_candidate_id_unique"
  ON "employees" ("candidate_id") WHERE "candidate_id" IS NOT NULL;
