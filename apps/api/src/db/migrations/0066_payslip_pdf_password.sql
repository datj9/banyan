-- Migration: 0066_payslip_pdf_password.sql
-- Description: HR-43 — add per-payslip PDF password columns.
--   `pdf_password_encrypted` stores the AES-256-GCM ciphertext of the random
--   32-char payslip password generated at run release. Encrypted via the
--   'payslip' key domain (same as numeric totals — shared key, see crypto.port.ts).
--   `password_emailed_at` is set by the payslip-password queue processor after
--   the password email is successfully delivered; null = not yet sent.
--   Both columns are nullable with no backfill — existing released payslips
--   receive their password lazily on first PDF download (HR-43 WS5).
-- Created: 2026-06-02

ALTER TABLE payslips ADD COLUMN IF NOT EXISTS pdf_password_encrypted text;
--> statement-breakpoint
ALTER TABLE payslips ADD COLUMN IF NOT EXISTS password_emailed_at timestamptz;
--> statement-breakpoint
COMMENT ON COLUMN payslips.pdf_password_encrypted IS 'AES-256-GCM ciphertext of the PDF password (payslip key domain); null until run released (HR-43)';
--> statement-breakpoint
COMMENT ON COLUMN payslips.password_emailed_at IS 'Timestamp set after password email is delivered; null = not yet sent; used for idempotency (HR-43)';

-- Rollback:
--   ALTER TABLE payslips
--     DROP COLUMN pdf_password_encrypted,
--     DROP COLUMN password_emailed_at;
