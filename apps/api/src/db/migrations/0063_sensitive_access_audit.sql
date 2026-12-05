-- HR-42 Phase 6: widen salary_access_log into the universal sensitive-access
-- trail. Adds the sensitive-data category and a self-service flag so every read
-- by every role (incl system_admin and employee-self) shares one queryable log.
ALTER TABLE "salary_access_log" ADD COLUMN IF NOT EXISTS "category" text;
--> statement-breakpoint
ALTER TABLE "salary_access_log" ADD COLUMN IF NOT EXISTS "viewer_is_self" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "salary_access_log_category_idx" ON "salary_access_log" ("category");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "salary_access_log_actor_idx" ON "salary_access_log" ("actor_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "salary_access_log_at_idx" ON "salary_access_log" ("at");
