-- Phase 2 of self system upgrade: LLM-drafted plan documents.
-- Phase 3 of self system upgrade: structured patch_json the LLM produces
-- once a plan is confirmed (admin still reviews before any MR is opened).
--
-- Reversible:
--   DROP TABLE "upgrade_plan_feedback";
--   DROP TABLE "upgrade_plans";

CREATE TABLE IF NOT EXISTS "upgrade_plans" (
  "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "title"                 text NOT NULL,
  "plan_md"               text NOT NULL,
  -- draft → confirmed → applied; archived is a soft delete from any state.
  "status"                text NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'confirmed', 'applied', 'archived')
  ),
  "llm_model"             text NOT NULL,
  -- Phase 3: populated when admin requests the LLM to turn the confirmed
  -- plan into a structured patch (list of file edits). Null until then.
  "patch_json"            jsonb,
  "patch_generated_at"    timestamptz,
  -- Phase 3 (future): the URL of the MR the bot opened, once we wire up
  -- GitHub integration. Left nullable because plans can ship via the
  -- copy-to-clipboard fallback.
  "mr_url"                text,
  "generated_by_user_id"  uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "generated_at"          timestamptz NOT NULL DEFAULT now(),
  "confirmed_at"          timestamptz,
  "applied_at"            timestamptz
);

CREATE INDEX IF NOT EXISTS "upgrade_plans_status_idx"
  ON "upgrade_plans" ("status", "generated_at" DESC);

CREATE INDEX IF NOT EXISTS "upgrade_plans_generated_at_idx"
  ON "upgrade_plans" ("generated_at" DESC);

-- Junction: which feedback items the plan was synthesized from. The plan
-- is the unit of admin review, but we keep the feedback link so the
-- admin can trace each plan back to its source pain points.
CREATE TABLE IF NOT EXISTS "upgrade_plan_feedback" (
  "plan_id"     uuid NOT NULL REFERENCES "upgrade_plans"("id") ON DELETE CASCADE,
  "feedback_id" uuid NOT NULL REFERENCES "user_feedback"("id") ON DELETE CASCADE,
  PRIMARY KEY ("plan_id", "feedback_id")
);

CREATE INDEX IF NOT EXISTS "upgrade_plan_feedback_feedback_idx"
  ON "upgrade_plan_feedback" ("feedback_id");
