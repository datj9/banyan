CREATE TABLE IF NOT EXISTS "llm_provider_config" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "fast_model" text NOT NULL,
  "base_url" text,
  "api_key_cipher" text,
  "api_key_key_id" text,
  "updated_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'llm_provider_config_provider_check'
  ) THEN
    ALTER TABLE "llm_provider_config"
    ADD CONSTRAINT "llm_provider_config_provider_check"
    CHECK ("provider" IN ('gemini', 'openai', 'claude', 'openai-compatible', 'anthropic-compatible'));
  END IF;
END $$;
