-- HR-18 slice 5: offers table + delivery state. One offer per candidate;
-- compensation fields are HR/system_admin-only at the controller layer.

CREATE TYPE "offer_delivery_state" AS ENUM ('queued', 'delivered', 'bounced', 'failed');

CREATE TABLE IF NOT EXISTS "offers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_id" uuid NOT NULL UNIQUE,
  "salary_amount" numeric(14, 2) NOT NULL,
  "salary_currency" text NOT NULL,
  "bonus_amount" numeric(14, 2),
  "start_date" date NOT NULL,
  "letter_s3_bucket" text NOT NULL,
  "letter_s3_key" text NOT NULL,
  "delivery_state" "offer_delivery_state" NOT NULL DEFAULT 'queued',
  "decline_reason" text,
  "sent_by_user_id" uuid NOT NULL,
  "sent_at" timestamp with time zone DEFAULT now() NOT NULL,
  "accepted_at" timestamp with time zone,
  "declined_at" timestamp with time zone,
  "delivered_at" timestamp with time zone,
  "delivery_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "offers" ADD CONSTRAINT "offers_candidate_id_candidates_id_fk"
  FOREIGN KEY ("candidate_id") REFERENCES "public"."candidates"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "offers" ADD CONSTRAINT "offers_sent_by_user_id_users_id_fk"
  FOREIGN KEY ("sent_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;

CREATE INDEX IF NOT EXISTS "offers_candidate_idx" ON "offers" ("candidate_id");
CREATE INDEX IF NOT EXISTS "offers_delivery_state_idx" ON "offers" ("delivery_state");
