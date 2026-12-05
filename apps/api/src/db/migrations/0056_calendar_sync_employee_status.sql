CREATE TABLE IF NOT EXISTS calendar_sync_employee_status (
  employee_id uuid PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  calendar_id text NOT NULL,
  status text NOT NULL DEFAULT 'not_configured' CHECK (status IN ('not_configured', 'pending', 'active', 'failed', 'disabled')),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_failure_at timestamptz,
  last_error text,
  active_channel_id uuid REFERENCES calendar_push_channels(id) ON DELETE SET NULL,
  channel_expiration timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS calendar_sync_employee_status_status_idx
  ON calendar_sync_employee_status(status);

CREATE INDEX IF NOT EXISTS calendar_sync_employee_status_calendar_id_idx
  ON calendar_sync_employee_status(calendar_id);

CREATE INDEX IF NOT EXISTS calendar_sync_employee_status_updated_at_idx
  ON calendar_sync_employee_status(updated_at);
