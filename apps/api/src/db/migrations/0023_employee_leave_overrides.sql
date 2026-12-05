-- Admin-managed per-employee leave overrides.
-- quotaOverride: replaces the policy-calculated annual quota when set.
-- adjustment: delta (positive or negative) added on top of the accrued balance.
--
-- Reversible:
--   DROP TABLE "employee_leave_overrides";
--   -- Delete admin-adjustment rows that have NULL leave_request_id first:
--   DELETE FROM "leave_audit_log" WHERE "action" = 'admin_adjusted';
--   ALTER TABLE "leave_audit_log" ALTER COLUMN "leave_request_id" SET NOT NULL;

CREATE TABLE IF NOT EXISTS "employee_leave_overrides" (
  "id"             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "employee_id"    uuid        NOT NULL REFERENCES "employees"("id") ON DELETE CASCADE,
  "year"           integer     NOT NULL,
  "leave_type"     text        NOT NULL,
  "quota_override" numeric(6, 1),
  "adjustment"     numeric(6, 1),
  "updated_at"     timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "employee_leave_overrides_unique"
  ON "employee_leave_overrides" ("employee_id", "year", "leave_type");

CREATE INDEX IF NOT EXISTS "employee_leave_overrides_employee_idx"
  ON "employee_leave_overrides" ("employee_id");

-- Make leave_request_id nullable so admin-adjustment audit rows
-- (which have no associated leave request) can be inserted.
ALTER TABLE "leave_audit_log"
  ALTER COLUMN "leave_request_id" DROP NOT NULL;

-- Replace the full index with a partial index that skips NULL rows
-- (admin-adjustment rows have no leave_request_id).
CREATE INDEX IF NOT EXISTS "leave_audit_log_request_non_null_idx"
  ON "leave_audit_log" ("leave_request_id", "at" DESC)
  WHERE "leave_request_id" IS NOT NULL;
