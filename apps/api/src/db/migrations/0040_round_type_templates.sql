CREATE TABLE IF NOT EXISTS "round_type_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "expected_minutes" integer NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "round_type_templates" ADD CONSTRAINT "round_type_templates_created_by_user_id_users_id_fk"
  FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;

-- Only one active (non-archived) template can hold a given name; archived rows
-- are excluded so HR can reuse the name after archival.
CREATE UNIQUE INDEX IF NOT EXISTS "round_type_templates_name_active_unique"
  ON "round_type_templates" ("name") WHERE "archived_at" IS NULL;

CREATE INDEX IF NOT EXISTS "round_type_templates_archived_at_idx"
  ON "round_type_templates" ("archived_at");
