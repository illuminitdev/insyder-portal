ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "industry" text;
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "size_band" text;
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "technologies" text[] DEFAULT '{}'::text[] NOT NULL;
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "growth_signal" text;
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "customer_status" text DEFAULT 'prospect' NOT NULL;

CREATE TABLE IF NOT EXISTS "idempotency_records" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "route_key" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "payload_hash" text NOT NULL,
  "status_code" integer NOT NULL,
  "response_json" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "idempotency_ws_route_key_uidx"
  ON "idempotency_records" ("workspace_id", "route_key", "idempotency_key");

CREATE TABLE IF NOT EXISTS "market_previews" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "offer_text" text NOT NULL,
  "website" text,
  "criteria_json" jsonb NOT NULL,
  "estimated_units" integer DEFAULT 1 NOT NULL,
  "created_by" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "market_previews_ws_idx" ON "market_previews" ("workspace_id");

CREATE TABLE IF NOT EXISTS "markets" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "offer_id" text,
  "name" text NOT NULL,
  "website" text,
  "offer_text" text NOT NULL,
  "reviewed_criteria_json" jsonb NOT NULL,
  "filters_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "annual_contract_min" integer,
  "annual_contract_max" integer,
  "currency" text DEFAULT 'GBP' NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "owner_id" text NOT NULL,
  "refresh_schedule" text DEFAULT 'manual' NOT NULL,
  "unit_cap" integer DEFAULT 10 NOT NULL,
  "last_job_id" text,
  "last_snapshot_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "markets_ws_idx" ON "markets" ("workspace_id");

CREATE TABLE IF NOT EXISTS "market_accounts" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "market_id" text NOT NULL REFERENCES "markets"("id") ON DELETE CASCADE,
  "account_id" text NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
  "fit_industry" boolean DEFAULT false NOT NULL,
  "fit_size" boolean DEFAULT false NOT NULL,
  "fit_reasons_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "incumbent_name" text,
  "is_ambiguous_subsidiary" boolean DEFAULT false NOT NULL,
  "status" text DEFAULT 'eligible' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "market_accounts_market_account_uidx"
  ON "market_accounts" ("market_id", "account_id");
CREATE INDEX IF NOT EXISTS "market_accounts_ws_idx"
  ON "market_accounts" ("workspace_id", "market_id");
