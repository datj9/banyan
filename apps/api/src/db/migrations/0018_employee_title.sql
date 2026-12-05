-- Free-form job title (e.g. "Senior Backend Engineer"). Distinct from
-- `job_grade`, which is the structured grade slug. NULL = unset.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS title text;
