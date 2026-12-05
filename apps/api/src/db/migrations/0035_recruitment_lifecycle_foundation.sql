CREATE TYPE "candidate_stage_v2" AS ENUM (
  'new',
  'interviewing',
  'offer_sent',
  'offer_accepted',
  'offer_declined',
  'hired',
  'rejected',
  'withdrawn'
);

CREATE TYPE "candidate_file_kind" AS ENUM ('cv', 'offer_letter', 'reject_letter');

ALTER TABLE "candidates" ALTER COLUMN "stage" DROP DEFAULT;
ALTER TABLE "candidates" ALTER COLUMN "stage" TYPE "candidate_stage_v2" USING CASE "stage"::text
  WHEN 'applied' THEN 'new'::candidate_stage_v2
  WHEN 'screening' THEN 'new'::candidate_stage_v2
  WHEN 'interview' THEN 'interviewing'::candidate_stage_v2
  WHEN 'offer' THEN 'offer_sent'::candidate_stage_v2
  WHEN 'hired' THEN 'hired'::candidate_stage_v2
  WHEN 'rejected' THEN 'rejected'::candidate_stage_v2
  ELSE 'new'::candidate_stage_v2
END;
ALTER TABLE "candidates" ALTER COLUMN "stage" SET DEFAULT 'new';

DROP TYPE "candidate_stage";
ALTER TYPE "candidate_stage_v2" RENAME TO "candidate_stage";

ALTER TABLE "candidate_files" ADD COLUMN "kind" "candidate_file_kind" NOT NULL DEFAULT 'cv';

CREATE TABLE IF NOT EXISTS "candidate_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_id" uuid NOT NULL,
  "event_type" text NOT NULL,
  "from_stage" "candidate_stage",
  "to_stage" "candidate_stage",
  "actor_user_id" uuid,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "candidate_events" ADD CONSTRAINT "candidate_events_candidate_id_candidates_id_fk"
  FOREIGN KEY ("candidate_id") REFERENCES "public"."candidates"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "candidate_events" ADD CONSTRAINT "candidate_events_actor_user_id_users_id_fk"
  FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;

CREATE INDEX IF NOT EXISTS "candidate_events_candidate_occurred_at_idx" ON "candidate_events" USING btree ("candidate_id", "occurred_at");
CREATE INDEX IF NOT EXISTS "candidate_events_event_type_idx" ON "candidate_events" USING btree ("event_type");

INSERT INTO "candidate_events" ("candidate_id", "event_type", "from_stage", "to_stage", "actor_user_id", "payload", "occurred_at")
SELECT "id", 'created', NULL, "stage", NULL, '{"note":"pre-migration"}'::jsonb, "created_at"
FROM "candidates"
WHERE NOT EXISTS (
  SELECT 1
  FROM "candidate_events"
  WHERE "candidate_events"."candidate_id" = "candidates"."id"
    AND "candidate_events"."event_type" = 'created'
);

CREATE OR REPLACE FUNCTION reject_candidate_events_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'candidate_events is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER candidate_events_reject_update
BEFORE UPDATE ON "candidate_events"
FOR EACH ROW EXECUTE FUNCTION reject_candidate_events_mutation();

CREATE TRIGGER candidate_events_reject_delete
BEFORE DELETE ON "candidate_events"
FOR EACH ROW EXECUTE FUNCTION reject_candidate_events_mutation();
