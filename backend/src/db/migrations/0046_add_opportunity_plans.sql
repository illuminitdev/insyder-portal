CREATE TABLE IF NOT EXISTS "opportunity_plans" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "opportunity_id" text NOT NULL REFERENCES "predictive_opportunities"("id") ON DELETE CASCADE,
  "account_id" text NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
  "status" text DEFAULT 'draft' NOT NULL,
  "current_revision_id" text,
  "version" integer DEFAULT 1 NOT NULL,
  "stale_reasons_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "source_snapshot_json" jsonb NOT NULL,
  "approved_by" text,
  "approved_at" timestamp with time zone,
  "created_by" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "opp_plans_opp_uidx"
  ON "opportunity_plans" ("opportunity_id");
CREATE INDEX IF NOT EXISTS "opp_plans_ws_idx"
  ON "opportunity_plans" ("workspace_id", "status");

CREATE TABLE IF NOT EXISTS "opportunity_plan_revisions" (
  "id" text PRIMARY KEY NOT NULL,
  "plan_id" text NOT NULL REFERENCES "opportunity_plans"("id") ON DELETE CASCADE,
  "revision_number" integer NOT NULL,
  "model" text NOT NULL,
  "prompt_version" text NOT NULL,
  "unit_cost" integer DEFAULT 0 NOT NULL,
  "sections_json" jsonb NOT NULL,
  "user_edited" boolean DEFAULT false NOT NULL,
  "created_by" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "opp_plan_rev_plan_idx"
  ON "opportunity_plan_revisions" ("plan_id", "revision_number");
