CREATE TABLE IF NOT EXISTS "public_holidays" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "country_code" text NOT NULL,
  "date" date NOT NULL,
  "name" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "public_holidays_country_date_unique" ON "public_holidays" ("country_code","date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "public_holidays_country_date_idx" ON "public_holidays" ("country_code","date");
