-- Migration 0055: per-request outbound third-party / LLM audit log
--
-- Records ONE row per outbound call to an external provider (LLM via
-- Gemini/OpenRouter/LiteLLM, Google Calendar, Vision OCR, OpenExchangeRates,
-- S3/MinIO, …). This is distinct from llm_usage_monthly, which is only a
-- per-user monthly cost accumulator for budget enforcement and cannot answer
-- "what calls did we make, when, how slow, and did they fail?".
--
-- Written best-effort by OutboundAuditService — a failed audit insert is
-- swallowed (logged) so it never breaks the user-facing request.
--
-- Prompt/response bodies are intentionally NOT stored (PII + size). `metadata`
-- holds small, non-sensitive context only. Rows are append-only and expected to
-- be pruned by a future retention job.

CREATE TABLE outbound_request_log (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  provider      text        NOT NULL,
  operation     text        NOT NULL,
  actor_user_id uuid        REFERENCES users(id) ON DELETE SET NULL,
  model_id      text,
  status        text        NOT NULL,
  latency_ms    integer     NOT NULL DEFAULT 0,
  input_tokens  bigint,
  output_tokens bigint,
  cost_cents    bigint,
  http_status   integer,
  error_message text,
  metadata      jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX outbound_request_log_provider_created_idx
  ON outbound_request_log (provider, created_at);

CREATE INDEX outbound_request_log_actor_created_idx
  ON outbound_request_log (actor_user_id, created_at);

COMMENT ON TABLE outbound_request_log IS
  'Per-request audit trail of outbound calls to LLM providers and third-party '
  'services. Written best-effort by OutboundAuditService. No prompt/response '
  'bodies are stored.';

COMMENT ON COLUMN outbound_request_log.provider IS
  'Logical provider key, e.g. gemini, openrouter, litellm, google_calendar, '
  'vision, openexchangerates, s3.';

COMMENT ON COLUMN outbound_request_log.operation IS
  'Logical operation, e.g. llm.generateObject, llm.generateText, llm.streamText.';

COMMENT ON COLUMN outbound_request_log.status IS
  '''success'' or ''error''.';

COMMENT ON COLUMN outbound_request_log.cost_cents IS
  'Computed USD cents for LLM calls via llm-pricing.ts priceFor(); NULL for '
  'non-LLM providers.';
