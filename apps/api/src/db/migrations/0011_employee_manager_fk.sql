-- Add FK constraint to employees.manager_id → employees.id ON DELETE SET NULL
-- Reversible: DROP CONSTRAINT employees_manager_id_fk

ALTER TABLE "employees"
  ADD CONSTRAINT "employees_manager_id_fk"
  FOREIGN KEY ("manager_id")
  REFERENCES "employees"("id")
  ON DELETE SET NULL;
