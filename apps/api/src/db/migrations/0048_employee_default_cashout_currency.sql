-- Add default_cashout_currency to employees.
-- Nullable text, ISO 4217 code (e.g. IDR, USD, VND).
-- Validated at the application layer; NULL means "no default set".
ALTER TABLE "employees" ADD COLUMN "default_cashout_currency" text;
