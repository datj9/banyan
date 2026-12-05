-- Migration 0054: per-user monthly LLM spend accumulator
--
-- Backs LlmBudgetService. After every accounted Gemini/OpenRouter call, the
-- service does an INSERT ... ON CONFLICT DO UPDATE keyed on (user_id,
-- year_month) so the running monthly token + cost totals stay current.
--
-- `year_month` is a string 'YYYY-MM' slice (UTC) — we intentionally do not
-- use a timestamptz because roll-over is logical (calendar month) and storing
-- the string lets the composite PK serve as the lookup index without bringing
-- in a date functional index.
--
-- LLM_BUDGET_USD_CENTS_PER_USER_MONTH (env, default 50) bounds cost_cents;
-- when a row's cost_cents >= cap the next call is rejected with 403.

CREATE TABLE llm_usage_monthly (
  user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year_month    text        NOT NULL,
  input_tokens  bigint      NOT NULL DEFAULT 0,
  output_tokens bigint      NOT NULL DEFAULT 0,
  cost_cents    bigint      NOT NULL DEFAULT 0,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT llm_usage_monthly_pk PRIMARY KEY (user_id, year_month)
);

COMMENT ON TABLE llm_usage_monthly IS
  'Per-user monthly accumulator for LLM spend. Updated via UPSERT after each '
  'accounted AI call. Read by LlmBudgetService.assertWithinBudget() to enforce '
  'LLM_BUDGET_USD_CENTS_PER_USER_MONTH (env).';

COMMENT ON COLUMN llm_usage_monthly.year_month IS
  'UTC calendar month as ''YYYY-MM''. Rolls over at month boundary — older '
  'rows stay around for audit/reporting until pruned by a future job.';

COMMENT ON COLUMN llm_usage_monthly.cost_cents IS
  'Cumulative integer USD cents charged this month, computed via '
  'llm-pricing.ts priceFor() and rounded UP per call.';
