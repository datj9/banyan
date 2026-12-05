-- Migration: 0067_notification_settings.sql
-- Description: HR-43 WS6 — per-key notification enable/disable settings table
--   and an immutable audit log for every toggle (ISO 27001 A.12.4.1).
--
--   notification_settings : one row per catalog key; absence = enabled (fail-open).
--   notification_audit_log: append-only history of every toggle.
-- Created: 2026-06-02

CREATE TABLE IF NOT EXISTS notification_settings (
  key        text PRIMARY KEY,
  enabled    boolean NOT NULL DEFAULT true,
  updated_by text    NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
COMMENT ON TABLE notification_settings IS 'Per-key email notification toggle; absence of a row means enabled (HR-43)';
--> statement-breakpoint
COMMENT ON COLUMN notification_settings.key IS 'Notification catalog key, e.g. payslip_password';
--> statement-breakpoint
COMMENT ON COLUMN notification_settings.enabled IS 'false = suppressed; true = active (default)';

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS notification_audit_log (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  key          text        NOT NULL,
  enabled      boolean     NOT NULL,
  actor_user_id text       NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
COMMENT ON TABLE notification_audit_log IS 'Immutable audit trail of every notification toggle (ISO 27001 A.12.4.1, HR-43)';

-- Rollback:
--   DROP TABLE IF EXISTS notification_audit_log;
--   DROP TABLE IF EXISTS notification_settings;
