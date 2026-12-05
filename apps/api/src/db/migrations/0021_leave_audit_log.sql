-- Append-only audit trail for leave-request lifecycle events. Mirrors the
-- shape of salary_access_log but scoped to leave actions: create, approve,
-- reject, cancel. Accrual events live separately in leave_accrual_events.
--
-- Reversible: DROP TABLE "leave_audit_log";

CREATE TABLE IF NOT EXISTS "leave_audit_log" (
  "id"                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "actor_id"          uuid NOT NULL,
  "actor_role"        text NOT NULL,
  "employee_id"       uuid NOT NULL,
  "leave_request_id"  uuid NOT NULL,
  "action"            text NOT NULL,
  "from_status"       text,
  "to_status"         text,
  "leave_type"        text,
  "days"              numeric(5, 1),
  "comment"           text,
  "ip"                text,
  "at"                timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "leave_audit_log_employee_at_idx"
  ON "leave_audit_log" ("employee_id", "at" DESC);

CREATE INDEX IF NOT EXISTS "leave_audit_log_actor_at_idx"
  ON "leave_audit_log" ("actor_id", "at" DESC);

CREATE INDEX IF NOT EXISTS "leave_audit_log_request_idx"
  ON "leave_audit_log" ("leave_request_id", "at" DESC);
