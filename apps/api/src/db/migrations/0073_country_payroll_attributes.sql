-- Per-country declaration of the employee inputs a payroll formula may read.
-- Adding a country's categorical input is a data operation, not a migration.
CREATE TABLE IF NOT EXISTS "country_payroll_attributes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "country_code" text NOT NULL REFERENCES "countries"("code") ON UPDATE CASCADE,
  "key" text NOT NULL,
  "type" text NOT NULL,
  "enum_values" jsonb,
  "required" boolean NOT NULL DEFAULT false,
  "label" text NOT NULL,
  "display_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "country_payroll_attributes_unique"
  ON "country_payroll_attributes" ("country_code", "key");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'country_payroll_attributes_type_check'
  ) THEN
    ALTER TABLE "country_payroll_attributes"
    ADD CONSTRAINT "country_payroll_attributes_type_check"
    CHECK ("type" in ('number', 'enum', 'bool'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'country_payroll_attributes_enum_check'
  ) THEN
    ALTER TABLE "country_payroll_attributes"
    ADD CONSTRAINT "country_payroll_attributes_enum_check"
    CHECK ("type" <> 'enum' or ("enum_values" is not null and jsonb_array_length("enum_values") > 0));
  END IF;
END $$;

-- Per-employee attribute values. Typing is enforced by the schema table above,
-- not by the column. NEVER store salary or any encrypted field here.
-- Written by NOTHING in MR A -- backfilled once, inert until MR B.
CREATE TABLE IF NOT EXISTS "employee_payroll_attributes" (
  "employee_id" uuid NOT NULL REFERENCES "employees"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "value" text NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "employee_payroll_attributes_uq"
  ON "employee_payroll_attributes" ("employee_id", "key");

CREATE INDEX IF NOT EXISTS "employee_payroll_attributes_employee_idx"
  ON "employee_payroll_attributes" ("employee_id");

-- Reserved column: nothing writes it yet -- payroll.runner.ts is untouched by
-- this MR, so every row (old and new) reads back the default of 1 until a
-- follow-up MR wires CURRENT_AST_VERSION through the runner. Metadata-only on
-- PG 16, so existing rows are not rewritten by this ALTER.
ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "formula_version" integer NOT NULL DEFAULT 1;

-- Declare the two legacy categorical columns this MR moves into the
-- attribute namespace. `dependents` is deliberately NOT declared here: it is
-- already a first-class numeric `EmployeeFieldName` read directly off
-- employee_payroll_profiles.dependents with no TK/0-style default hazard, and
-- payroll-profiles.controller.ts never validates it through this table (only
-- ptkpStatus/regionCode are). Declaring it here with no backfill and no
-- consumer would be dead, half-migrated surface.
-- `required: false` here: MR A only reads these attributes for validation of
-- values the caller chose to send. Requiredness belongs to MR B, once
-- employee_payroll_attributes becomes the write source of truth — marking
-- them required here would reject any PUT that omits the field, which is a
-- regression against the pre-MR-A behavior of defaulting it.
INSERT INTO country_payroll_attributes (country_code, key, type, enum_values, required, label, display_order) VALUES
  ('ID', 'ptkp_status', 'enum',
   '["TK/0","TK/1","TK/2","TK/3","K/0","K/1","K/2","K/3","K/4"]'::jsonb, false, 'PTKP status', 10),
  ('VN', 'region_code', 'enum', '["I","II","III","IV"]'::jsonb, false, 'Region', 10)
ON CONFLICT (country_code, key) DO NOTHING;

-- Backfill. Invariant H2: filtered on country_code AND value <> '' so a VN
-- employee never acquires ID's ptkp_status schema default of 'TK/0'. Also
-- constrained to the declared enum set: become-employee.controller.ts never
-- validated these legacy columns, so a historical typo must not become an
-- attribute row the new validation would reject on the employee's next edit.
INSERT INTO employee_payroll_attributes (employee_id, key, value)
SELECT employee_id, 'ptkp_status', ptkp_status
  FROM employee_payroll_profiles
 WHERE country_code = 'ID' AND ptkp_status <> ''
   AND ptkp_status IN ('TK/0','TK/1','TK/2','TK/3','K/0','K/1','K/2','K/3','K/4')
ON CONFLICT (employee_id, key) DO NOTHING;

INSERT INTO employee_payroll_attributes (employee_id, key, value)
SELECT employee_id, 'region_code', region_code
  FROM employee_payroll_profiles
 WHERE country_code = 'VN' AND region_code <> ''
   AND region_code IN ('I','II','III','IV')
ON CONFLICT (employee_id, key) DO NOTHING;
