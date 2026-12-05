-- HR-18 slice 3: round sequence + outcome scaffolding.
-- Adds the interviewer role, round_outcome enum, candidate_round_sequence
-- snapshots, interview lifecycle columns, panel-excuse fields, and the
-- interview_round_outcomes audit table (HR pass/fail/cancel decisions are
-- written here in slice 4 but the table is created now so the schema lands
-- atomically with the rest of the lifecycle scaffolding).

ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'interviewer';

CREATE TYPE "round_outcome" AS ENUM ('pending', 'passed', 'failed', 'cancelled');

CREATE TABLE IF NOT EXISTS "candidate_round_sequence" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_id" uuid NOT NULL,
  "template_id" uuid NOT NULL,
  "position" integer NOT NULL,
  "template_name" text NOT NULL,
  "template_description" text,
  "template_expected_minutes" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "candidate_round_sequence" ADD CONSTRAINT "candidate_round_sequence_candidate_id_candidates_id_fk"
  FOREIGN KEY ("candidate_id") REFERENCES "public"."candidates"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "candidate_round_sequence" ADD CONSTRAINT "candidate_round_sequence_template_id_round_type_templates_id_fk"
  FOREIGN KEY ("template_id") REFERENCES "public"."round_type_templates"("id") ON DELETE no action ON UPDATE no action;

CREATE INDEX IF NOT EXISTS "candidate_round_sequence_candidate_idx"
  ON "candidate_round_sequence" ("candidate_id");
CREATE UNIQUE INDEX IF NOT EXISTS "candidate_round_sequence_position_unique"
  ON "candidate_round_sequence" ("candidate_id", "position");

CREATE TABLE IF NOT EXISTS "interview_round_outcomes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "interview_id" uuid NOT NULL UNIQUE,
  "outcome" "round_outcome" NOT NULL,
  "decided_by_user_id" uuid NOT NULL,
  "notes" text,
  "decided_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "interview_round_outcomes" ADD CONSTRAINT "interview_round_outcomes_interview_id_interviews_id_fk"
  FOREIGN KEY ("interview_id") REFERENCES "public"."interviews"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "interview_round_outcomes" ADD CONSTRAINT "interview_round_outcomes_decided_by_user_id_users_id_fk"
  FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;

ALTER TABLE "interviews" ADD COLUMN "sequence_position" integer;
ALTER TABLE "interviews" ADD COLUMN "round_outcome" "round_outcome" NOT NULL DEFAULT 'pending';
ALTER TABLE "interviews" ADD COLUMN "cancelled_at" timestamp with time zone;
ALTER TABLE "interviews" ADD COLUMN "cancellation_reason" text;

CREATE INDEX IF NOT EXISTS "interviews_round_outcome_idx"
  ON "interviews" ("round_outcome");

ALTER TABLE "interview_interviewers" ADD COLUMN "excused_at" timestamp with time zone;
ALTER TABLE "interview_interviewers" ADD COLUMN "excused_by_user_id" uuid;
ALTER TABLE "interview_interviewers" ADD COLUMN "excused_reason" text;

ALTER TABLE "interview_interviewers" ADD CONSTRAINT "interview_interviewers_excused_by_user_id_users_id_fk"
  FOREIGN KEY ("excused_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
