CREATE TABLE IF NOT EXISTS "role_route_permissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "role" "role" NOT NULL,
  "route_key" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "role_route_permissions_role_route_idx" UNIQUE ("role", "route_key")
);

CREATE TABLE IF NOT EXISTS "permission_audit_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "actor_user_id" uuid NOT NULL,
  "actor_email" text NOT NULL,
  "role" "role" NOT NULL,
  "route_key" text NOT NULL,
  "action" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
