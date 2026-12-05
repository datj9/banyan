-- Migration: 0069_email_recipient_filter.sql
-- Description: HR-44 — admin-managed email allow/deny list and immutable audit log.
--
--   email_recipient_filter  : one row per filter entry (pattern + list_type).
--   email_filter_audit_log  : append-only history of every add/remove (ISO 27001 A.12.4.1).
-- Created: 2026-06-02

CREATE TABLE IF NOT EXISTS email_recipient_filter (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  pattern     text        NOT NULL,
  list_type   text        NOT NULL,
  note        text,
  created_by  text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
COMMENT ON TABLE email_recipient_filter IS 'Admin-managed email recipient allow/deny list (HR-44)';
--> statement-breakpoint
COMMENT ON COLUMN email_recipient_filter.pattern IS 'Normalized lowercase address (alice@x.com) or domain (x.com / @x.com)';
--> statement-breakpoint
COMMENT ON COLUMN email_recipient_filter.list_type IS 'whitelist or blacklist';

--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS email_recipient_filter_pattern_list_type_unique
  ON email_recipient_filter (pattern, list_type);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS email_filter_audit_log (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  action        text        NOT NULL,
  pattern       text        NOT NULL,
  list_type     text        NOT NULL,
  actor_user_id text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
COMMENT ON TABLE email_filter_audit_log IS 'Immutable audit trail of every email filter add/remove (ISO 27001 A.12.4.1, HR-44)';

-- Rollback:
--   DROP TABLE IF EXISTS email_filter_audit_log;
--   DROP INDEX IF EXISTS email_recipient_filter_pattern_list_type_unique;
--   DROP TABLE IF EXISTS email_recipient_filter;
