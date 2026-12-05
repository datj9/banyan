-- Add nullable phone column to employees for HR-editable contact info.
-- Reversible: ALTER TABLE "employees" DROP COLUMN "phone";

ALTER TABLE "employees"
  ADD COLUMN "phone" text;
