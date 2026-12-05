-- ─── Enums ──────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "candidate_stage" AS ENUM ('applied','screening','interview','offer','hired','rejected');
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "interview_type" AS ENUM ('phone','video','onsite');
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "feedback_recommendation" AS ENUM ('hire','no_hire','maybe');
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

-- ─── Tables ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "candidates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "full_name" text NOT NULL,
  "email" text NOT NULL,
  "phone" text,
  "position_applied" text NOT NULL,
  "source" text,
  "notes" text,
  "stage" "candidate_stage" DEFAULT 'applied' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "candidates_email_unique" UNIQUE("email")
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "candidate_files" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_id" uuid NOT NULL,
  "uploaded_by_user_id" uuid NOT NULL,
  "s3_bucket" text NOT NULL,
  "s3_key" text NOT NULL,
  "original_name" text NOT NULL,
  "content_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cv_summaries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_file_id" uuid NOT NULL,
  "candidate_id" uuid NOT NULL,
  "key_skills" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "experience_years" integer,
  "education" jsonb,
  "languages" jsonb,
  "achievements" jsonb,
  "raw_summary" text,
  "model_used" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "interviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_id" uuid NOT NULL,
  "scheduled_at" timestamp with time zone NOT NULL,
  "duration_minutes" integer DEFAULT 60 NOT NULL,
  "interview_type" "interview_type" NOT NULL,
  "location" text,
  "notes" text,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "interview_interviewers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "interview_id" uuid NOT NULL,
  "user_id" uuid NOT NULL
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "interview_feedback" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "interview_id" uuid NOT NULL,
  "interviewer_user_id" uuid NOT NULL,
  "rating" integer NOT NULL,
  "strengths" text,
  "weaknesses" text,
  "recommendation" "feedback_recommendation" NOT NULL,
  "comments" text,
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- ─── Foreign keys ───────────────────────────────────────────────────────────

DO $$ BEGIN
  ALTER TABLE "candidate_files" ADD CONSTRAINT "candidate_files_candidate_id_candidates_id_fk"
    FOREIGN KEY ("candidate_id") REFERENCES "public"."candidates"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cv_summaries" ADD CONSTRAINT "cv_summaries_candidate_file_id_candidate_files_id_fk"
    FOREIGN KEY ("candidate_file_id") REFERENCES "public"."candidate_files"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cv_summaries" ADD CONSTRAINT "cv_summaries_candidate_id_candidates_id_fk"
    FOREIGN KEY ("candidate_id") REFERENCES "public"."candidates"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "interviews" ADD CONSTRAINT "interviews_candidate_id_candidates_id_fk"
    FOREIGN KEY ("candidate_id") REFERENCES "public"."candidates"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "interview_interviewers" ADD CONSTRAINT "interview_interviewers_interview_id_interviews_id_fk"
    FOREIGN KEY ("interview_id") REFERENCES "public"."interviews"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "interview_interviewers" ADD CONSTRAINT "interview_interviewers_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "interview_feedback" ADD CONSTRAINT "interview_feedback_interview_id_interviews_id_fk"
    FOREIGN KEY ("interview_id") REFERENCES "public"."interviews"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "interview_feedback" ADD CONSTRAINT "interview_feedback_interviewer_user_id_users_id_fk"
    FOREIGN KEY ("interviewer_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

-- ─── Indexes ────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS "candidates_stage_idx" ON "candidates" USING btree ("stage");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "candidates_email_idx" ON "candidates" USING btree ("email");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "candidate_files_candidate_idx" ON "candidate_files" USING btree ("candidate_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_summaries_candidate_idx" ON "cv_summaries" USING btree ("candidate_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_summaries_file_idx" ON "cv_summaries" USING btree ("candidate_file_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "interviews_candidate_idx" ON "interviews" USING btree ("candidate_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "interviews_scheduled_idx" ON "interviews" USING btree ("scheduled_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "interview_interviewers_unique" ON "interview_interviewers" USING btree ("interview_id","user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "interview_feedback_unique" ON "interview_feedback" USING btree ("interview_id","interviewer_user_id");
