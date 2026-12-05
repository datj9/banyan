-- Align employees.country_code DB-level default with the Drizzle schema
-- (countryCode: text('country_code').notNull().default('ID')).
--
-- The original add-column migration (0009_payroll_module) backfilled existing
-- rows then set NOT NULL, but never installed a DEFAULT, so any insert that
-- relied on the schema-declared default (e.g. ensureEmployee) failed with
-- "null value in column country_code violates not-null constraint".
ALTER TABLE "employees" ALTER COLUMN "country_code" SET DEFAULT 'ID';
