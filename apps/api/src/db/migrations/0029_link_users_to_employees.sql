-- Backfill users.employee_id for accounts onboarded before the invite()
-- flow was fixed to link them. Match by email (case-insensitive) and
-- only touch rows that are currently unlinked, so re-running this is
-- a no-op once the linkage is in place.

UPDATE "users" AS u
SET "employee_id" = e."id",
    "updated_at"  = now()
FROM "employees" AS e
WHERE u."employee_id" IS NULL
  AND lower(u."email") = lower(e."email");
