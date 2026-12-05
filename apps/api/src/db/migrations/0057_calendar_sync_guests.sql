CREATE TABLE IF NOT EXISTS calendar_sync_guests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  guest_employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0 AND position <= 2),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT calendar_sync_guests_employee_position_idx
    UNIQUE (employee_id, position),
  CONSTRAINT calendar_sync_guests_employee_guest_idx
    UNIQUE (employee_id, guest_employee_id)
);

CREATE INDEX IF NOT EXISTS calendar_sync_guests_guest_employee_idx
  ON calendar_sync_guests(guest_employee_id);