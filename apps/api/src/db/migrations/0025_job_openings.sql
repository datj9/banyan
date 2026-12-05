-- Job openings table and link to candidates

DO $$ BEGIN
  CREATE TYPE "job_opening_status" AS ENUM ('open', 'on_hold', 'closed');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "employment_type" AS ENUM ('full_time', 'part_time', 'contract', 'internship');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "job_openings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "title" text NOT NULL,
  "department" text,
  "cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE SET NULL,
  "description" text,
  "requirements" text,
  "location" text,
  "employment_type" "employment_type" NOT NULL DEFAULT 'full_time',
  "status" "job_opening_status" NOT NULL DEFAULT 'open',
  "created_by_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "job_openings_status_idx" ON "job_openings" ("status");
CREATE INDEX IF NOT EXISTS "job_openings_cost_center_idx" ON "job_openings" ("cost_center_id");

-- Link candidates to job openings (nullable for existing rows)
ALTER TABLE "candidates"
  ADD COLUMN IF NOT EXISTS "job_opening_id" uuid REFERENCES "job_openings"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "candidates_job_opening_idx" ON "candidates" ("job_opening_id");
