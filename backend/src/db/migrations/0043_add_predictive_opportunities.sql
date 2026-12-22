ALTER TABLE "sources" ADD COLUMN IF NOT EXISTS "origin_id" text;
ALTER TABLE "sources" ADD COLUMN IF NOT EXISTS "source_kind" text DEFAULT 'third_party' NOT NULL;
ALTER TABLE "sources" ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone;

ALTER TABLE "evidence" ADD COLUMN IF NOT EXISTS "event_type" text DEFAULT 'general_signal' NOT NULL;
ALTER TABLE "evidence" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'active' NOT NULL;
ALTER TABLE "evidence" ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 1 NOT NULL;
ALTER TABLE "evidence" ADD COLUMN IF NOT EXISTS "is_contrary" boolean DEFAULT false NOT NULL;

CREATE TABLE IF NOT EXISTS "predictive_opportunities" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "account_id" text NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
  "offer_id" text DEFAULT 'default' NOT NULL,
  "playbook_id" text DEFAULT 'default' NOT NULL,
  "market_id" text,
  "stage" text DEFAULT 'open' NOT NULL,
  "score" integer DEFAULT 0 NOT NULL,
  "score_band" text DEFAULT 'low' NOT NULL,
  "factor_breakdown" jsonb NOT NULL,
  "rule_version" text DEFAULT 'v1' NOT NULL,
  "as_of_time" timestamp with time zone DEFAULT now() NOT NULL,
  "latest_event_at" timestamp with time zone NOT NULL,
  "rationale" text NOT NULL,
  "unknowns_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "contrary_evidence_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "next_step" text,
  "owner_id" text,
  "estimate_amount" integer,
  "estimate_currency" text,
  "estimate_basis" text,
  "estimate_label" text,
  "buying_window" text,
  "dismissed_at" timestamp with time zone,
  "dismiss_reason" text,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "pred_opp_ws_acc_offer_pb_uidx"
  ON "predictive_opportunities" ("workspace_id", "account_id", "offer_id", "playbook_id");
CREATE INDEX IF NOT EXISTS "pred_opp_ws_score_idx"
  ON "predictive_opportunities" ("workspace_id", "score", "latest_event_at");

CREATE TABLE IF NOT EXISTS "predictive_opportunity_evidence" (
  "id" text PRIMARY KEY NOT NULL,
  "predictive_opportunity_id" text NOT NULL REFERENCES "predictive_opportunities"("id") ON DELETE CASCADE,
  "evidence_id" text NOT NULL REFERENCES "evidence"("id") ON DELETE CASCADE,
  "role" text DEFAULT 'supporting' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "pred_opp_ev_uidx"
  ON "predictive_opportunity_evidence" ("predictive_opportunity_id", "evidence_id");

CREATE TABLE IF NOT EXISTS "predictive_opportunity_revisions" (
  "id" text PRIMARY KEY NOT NULL,
  "predictive_opportunity_id" text NOT NULL REFERENCES "predictive_opportunities"("id") ON DELETE CASCADE,
  "score" integer NOT NULL,
  "factor_breakdown" jsonb NOT NULL,
  "evidence_ids" text[] DEFAULT '{}'::text[] NOT NULL,
  "rule_version" text DEFAULT 'v1' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "pred_opp_rev_opp_idx"
  ON "predictive_opportunity_revisions" ("predictive_opportunity_id");

CREATE TABLE IF NOT EXISTS "predictive_opportunity_activities" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "predictive_opportunity_id" text NOT NULL REFERENCES "predictive_opportunities"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "note" text,
  "actor_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "pred_opp_act_opp_idx"
  ON "predictive_opportunity_activities" ("predictive_opportunity_id");
