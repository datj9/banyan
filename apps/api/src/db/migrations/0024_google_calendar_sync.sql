-- Google Calendar bidirectional sync tables + sourceType column on leave_requests

ALTER TABLE "leave_requests"
  ADD COLUMN "source_type" text NOT NULL DEFAULT 'portal';

CREATE TABLE IF NOT EXISTS "calendar_sync_mappings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "leave_request_id" uuid REFERENCES "leave_requests"("id") ON DELETE SET NULL,
  "google_event_id" text NOT NULL,
  "employee_id" uuid NOT NULL REFERENCES "employees"("id") ON DELETE CASCADE,
  "calendar_id" text NOT NULL,
  "sync_direction" text NOT NULL,
  "last_sync_error" text,
  "synced_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX "calendar_sync_event_calendar_unique"
  ON "calendar_sync_mappings" ("google_event_id", "calendar_id");
CREATE INDEX "calendar_sync_leave_request_idx"
  ON "calendar_sync_mappings" ("leave_request_id");
CREATE INDEX "calendar_sync_employee_idx"
  ON "calendar_sync_mappings" ("employee_id");

CREATE TABLE IF NOT EXISTS "calendar_push_channels" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "employee_id" uuid NOT NULL REFERENCES "employees"("id") ON DELETE CASCADE,
  "calendar_id" text NOT NULL,
  "resource_id" text NOT NULL,
  "token" text NOT NULL,
  "expiration" timestamp with time zone NOT NULL,
  "sync_token" text,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "calendar_push_active_expiration_idx"
  ON "calendar_push_channels" ("active", "expiration");
CREATE UNIQUE INDEX "calendar_push_calendar_unique"
  ON "calendar_push_channels" ("calendar_id")
  WHERE "active" = true;
