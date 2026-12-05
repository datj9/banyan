-- User feedback collected from any role. Admin curates entries by toggling
-- `do_upgrade` on the items that name a real pain point; flagged entries
-- feed the planning phase of the self system upgrade flow.
--
-- Reversible: DROP TABLE "user_feedback";

CREATE TABLE IF NOT EXISTS "user_feedback" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "submitted_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "submitted_by_email"  text NOT NULL,
  "submitted_by_role"   text NOT NULL,
  "title"               text NOT NULL,
  "body"                text NOT NULL,
  "do_upgrade"          boolean NOT NULL DEFAULT false,
  "submitted_at"        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "user_feedback_submitted_at_idx"
  ON "user_feedback" ("submitted_at" DESC);

CREATE INDEX IF NOT EXISTS "user_feedback_do_upgrade_idx"
  ON "user_feedback" ("do_upgrade", "submitted_at" DESC);

CREATE INDEX IF NOT EXISTS "user_feedback_user_idx"
  ON "user_feedback" ("submitted_by_user_id", "submitted_at" DESC);
