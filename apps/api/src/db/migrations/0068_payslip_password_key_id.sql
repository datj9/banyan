-- Migration: 0068_payslip_password_key_id.sql
-- Description: HR-43 — store the keyId for the PDF password ciphertext separately
--   from the totals keyId. The password is encrypted independently and may be
--   produced by a different provider/key version than the numeric totals
--   (e.g. after an OpenBao cutover). Decrypt pdf_password_encrypted with this
--   column, not payslips.key_id. Nullable: legacy rows decrypt via the totals
--   keyId fallback in app code until they are re-generated.
-- Created: 2026-06-03

ALTER TABLE payslips ADD COLUMN IF NOT EXISTS pdf_password_key_id text;
--> statement-breakpoint
COMMENT ON COLUMN payslips.pdf_password_key_id IS 'keyId for pdf_password_encrypted ciphertext; null = decrypt via totals key_id fallback (HR-43)';

-- Rollback:
--   ALTER TABLE payslips DROP COLUMN pdf_password_key_id;
