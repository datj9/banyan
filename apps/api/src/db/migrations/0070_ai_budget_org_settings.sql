ALTER TABLE "organization_settings"
ADD COLUMN IF NOT EXISTS "ai_budget_usd_cents_per_user_month" integer NOT NULL DEFAULT 50;

ALTER TABLE "organization_settings"
ADD COLUMN IF NOT EXISTS "ai_budget_usd_cents_org_month" integer NOT NULL DEFAULT 5000;

ALTER TABLE "organization_settings"
ADD COLUMN IF NOT EXISTS "ai_budget_type" text NOT NULL DEFAULT 'per_user';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'organization_settings_ai_budget_type_check'
  ) THEN
    ALTER TABLE "organization_settings"
    ADD CONSTRAINT "organization_settings_ai_budget_type_check"
    CHECK ("ai_budget_type" IN ('per_user', 'org_pool'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "llm_usage_monthly_year_month_idx"
ON "llm_usage_monthly" ("year_month");
