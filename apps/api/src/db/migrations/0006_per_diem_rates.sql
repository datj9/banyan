CREATE TABLE "per_diem_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"amount" integer NOT NULL,
	"currency" text DEFAULT 'IDR' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "per_diem_rates_kind_unique" UNIQUE("kind")
);
--> statement-breakpoint
ALTER TABLE "business_travel_requests" ADD COLUMN "currency" text DEFAULT 'IDR' NOT NULL;
