-- Migration 0038: travel_expense_audit_log table (HR-23)
--
-- Audit trail for every state transition on travel expense lines and
-- trip-level settlement events. Satisfies ISO 27001 A.12.4 (audit logging)
-- for financial data. Rows are never deleted — void operations update
-- line_status and write an audit row instead.

CREATE TABLE travel_expense_audit_log (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id         uuid        NOT NULL,  -- employee_id of the person performing the action
  actor_role       text        NOT NULL,
  employee_id      uuid        NOT NULL,  -- employee_id of the line / trip owner
  trip_id          uuid        NOT NULL,
  expense_line_id  uuid,                  -- null for trip-level events (e.g. submit, cancel)
  action           text        NOT NULL,  -- created|edited|submitted|approved|change_requested|voided|trip_canceled
  from_status      text,
  to_status        text,
  before           jsonb,
  after            jsonb,
  comment          text,
  ip               text,
  at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_travel_audit_trip_at
  ON travel_expense_audit_log (trip_id, at);

CREATE INDEX idx_travel_audit_actor_at
  ON travel_expense_audit_log (actor_id, at);

CREATE INDEX idx_travel_audit_line_at
  ON travel_expense_audit_log (expense_line_id, at)
  WHERE expense_line_id IS NOT NULL;
