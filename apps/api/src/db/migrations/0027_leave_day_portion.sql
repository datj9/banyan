-- Replace leave_requests.half_day boolean with day_portion text enum.
-- Backfill: true → 'first_half', false → 'full'.
-- Add CHECK constraint to enforce the three valid values.

ALTER TABLE "leave_requests" ADD COLUMN "day_portion" text NOT NULL DEFAULT 'full';
UPDATE "leave_requests" SET "day_portion" = 'first_half' WHERE "half_day" = true;
ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_day_portion_check"
  CHECK ("day_portion" IN ('full','first_half','second_half'));
ALTER TABLE "leave_requests" DROP COLUMN "half_day";
