CREATE TABLE "claim_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_id" text NOT NULL,
	"color" text DEFAULT '#94a3b8' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claim_categories_code_unique" UNIQUE("code")
);
--> statement-breakpoint
-- Backfill: rename legacy 'office' code on existing claims to the new 'office_supply' bucket.
UPDATE "reimbursement_claims" SET "category" = 'office_supply' WHERE "category" = 'office';
