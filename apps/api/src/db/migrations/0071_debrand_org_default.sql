-- De-brand: neutralize the default company name for fresh installs.
-- Existing rows keep their stored value (admins rename via Org Settings).
ALTER TABLE organization_settings ALTER COLUMN company_name SET DEFAULT 'Your Company';
