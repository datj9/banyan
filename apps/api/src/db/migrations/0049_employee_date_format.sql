-- 0049: add date_format to employees for per-user date display preference
ALTER TABLE employees ADD COLUMN date_format TEXT DEFAULT 'DD/MM/YYYY';