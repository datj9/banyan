-- HR-23: Add actor_user_id to travel_expense_audit_log.
-- This additive migration adds the missing column without modifying the
-- already-committed 0038 migration. ISO 27001 A.12.4 requires tracking both
-- the employee record (actor_id) and the user account that performed the
-- action. Nullable because automated system events (e.g. voidLinesOnTripCancel)
-- may not have a user session.
ALTER TABLE travel_expense_audit_log
  ADD COLUMN IF NOT EXISTS actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_travel_audit_actor_user_at
  ON travel_expense_audit_log (actor_user_id, at);
