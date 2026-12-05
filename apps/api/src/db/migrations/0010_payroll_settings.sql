CREATE TABLE "payroll_settings" (
  "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "country_code" text NOT NULL REFERENCES "countries"("code") ON UPDATE CASCADE,
  "key"          text NOT NULL,
  "value"        text NOT NULL,
  UNIQUE ("country_code", "key")
);
