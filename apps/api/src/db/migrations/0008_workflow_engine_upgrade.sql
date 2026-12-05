-- Migration 0008: workflow engine upgrade
--   1. Seed baseline job_grades rows (codes match the legacy enum so backfill works)
--   2. Replace employees.job_grade enum with text + FK to job_grades(code)
--   3. Add SLA / escalation columns to workflow_instances
--   4. Add fallback_approver_user_id to workflow_templates

INSERT INTO "job_grades" ("code", "name", "category", "sort_order", "active") VALUES
  ('c_level',            'C-Level',            'Leadership',             100, true),
  ('head_of_department', 'Head of Department', 'Leadership',              80, true),
  ('manager',            'Manager',            'Management',              60, true),
  ('executive',          'Executive',          'Individual Contributor',  40, true),
  ('associate',          'Associate',          'Individual Contributor',  20, true)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "job_grade_code" text;
--> statement-breakpoint
UPDATE "employees" SET "job_grade_code" = "job_grade"::text;
--> statement-breakpoint
ALTER TABLE "employees" ALTER COLUMN "job_grade_code" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "employees" DROP COLUMN "job_grade";
--> statement-breakpoint
ALTER TABLE "employees" RENAME COLUMN "job_grade_code" TO "job_grade";
--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_job_grade_fk"
  FOREIGN KEY ("job_grade") REFERENCES "job_grades"("code") ON UPDATE CASCADE;
--> statement-breakpoint
DROP TYPE IF EXISTS "job_grade";
--> statement-breakpoint
ALTER TABLE "workflow_instances" ADD COLUMN "sla_due_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "workflow_instances" ADD COLUMN "unassigned" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "workflow_instances" ADD COLUMN "escalated_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "workflow_instances" ADD COLUMN "escalation_reason" text;
--> statement-breakpoint
ALTER TABLE "workflow_templates" ADD COLUMN "fallback_approver_user_id" uuid;
