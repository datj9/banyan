-- Migration: 0065_encrypt_employee_pii.sql
-- Description: HR-42 — encrypt employee PII + the TOTP seed at rest.
--   Adds `*_encrypted` text columns alongside the existing plaintext PII
--   columns plus a single per-row `pii_key_id` tag. The application encrypts
--   via the 'pii' crypto key domain on write and decrypts on read; the legacy
--   plaintext columns are retained for back-compat but written NULL going
--   forward. The plaintext TOTP seed is replaced by an encrypted blob so a DB
--   reader can no longer mint valid 2FA codes.
-- Created: 2026-05-30

-- ── users: TOTP seed + recovery codes at rest ──────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret_encrypted text;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_key_id text;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_recovery_codes_encrypted text;
--> statement-breakpoint
COMMENT ON COLUMN users.totp_secret_encrypted IS 'Encrypted base32 TOTP seed (pii key domain); plaintext seed is never stored';
--> statement-breakpoint

-- ── employees: PII at rest ─────────────────────────────────────────────────
ALTER TABLE employees ADD COLUMN IF NOT EXISTS pii_key_id text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS dob_encrypted text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS religion_encrypted text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS id_card_address_encrypted text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS residential_address_encrypted text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bank_account_holder_name_encrypted text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bpjs_kesehatan_no_encrypted text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bpjs_ketenagakerjaan_no_encrypted text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS emergency_contact_name_encrypted text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS emergency_contact_number_encrypted text;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS emergency_contact_relation_encrypted text;
--> statement-breakpoint
COMMENT ON COLUMN employees.pii_key_id IS 'Provider/key tag shared by every *_encrypted PII column on this row (HR-42)';
--> statement-breakpoint

-- ── employees: non-PII birthday derivation ─────────────────────────────────
-- The company-wide birthday calendar only needs month + day, never the
-- age-revealing year. These two columns are derived on every write from the
-- (now-encrypted) date of birth so calendar filtering/sorting stays in SQL
-- without decrypting anything. Backfill from any surviving plaintext DOB so
-- existing rows keep their birthday before the next write nulls date_of_birth.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS birth_month integer;
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS birth_day integer;
--> statement-breakpoint
UPDATE employees
SET birth_month = EXTRACT(MONTH FROM date_of_birth)::integer,
    birth_day = EXTRACT(DAY FROM date_of_birth)::integer
WHERE date_of_birth IS NOT NULL AND birth_month IS NULL;
--> statement-breakpoint
COMMENT ON COLUMN employees.birth_month IS 'Non-PII birth month (1-12) for the birthday calendar; year stays encrypted in dob_encrypted (HR-42)';

-- Rollback:
--   ALTER TABLE users
--     DROP COLUMN totp_secret_encrypted,
--     DROP COLUMN totp_key_id,
--     DROP COLUMN totp_recovery_codes_encrypted;
--   ALTER TABLE employees
--     DROP COLUMN birth_month,
--     DROP COLUMN birth_day,
--     DROP COLUMN pii_key_id,
--     DROP COLUMN dob_encrypted,
--     DROP COLUMN religion_encrypted,
--     DROP COLUMN id_card_address_encrypted,
--     DROP COLUMN residential_address_encrypted,
--     DROP COLUMN bank_account_holder_name_encrypted,
--     DROP COLUMN bpjs_kesehatan_no_encrypted,
--     DROP COLUMN bpjs_ketenagakerjaan_no_encrypted,
--     DROP COLUMN emergency_contact_name_encrypted,
--     DROP COLUMN emergency_contact_number_encrypted,
--     DROP COLUMN emergency_contact_relation_encrypted;
