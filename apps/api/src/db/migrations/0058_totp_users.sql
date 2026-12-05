-- Migration: 0058_totp_users.sql
-- Description: Add TOTP/2FA columns to users table
-- Created: 2026-05-22

ALTER TABLE users ADD COLUMN totp_secret TEXT;
ALTER TABLE users ADD COLUMN totp_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN totp_enabled_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN totp_recovery_codes TEXT[];

-- Rollback: ALTER TABLE users DROP COLUMN totp_secret, DROP COLUMN totp_enabled, DROP COLUMN totp_enabled_at, DROP COLUMN totp_recovery_codes;
