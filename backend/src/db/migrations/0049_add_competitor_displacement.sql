CREATE TABLE IF NOT EXISTS "competitors" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "name" text NOT NULL,
  "products_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "related_offers_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "competitors_ws_idx"
  ON "competitors" ("workspace_id", "name");

CREATE TABLE IF NOT EXISTS "competitor_aliases" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "competitor_id" text NOT NULL REFERENCES "competitors"("id") ON DELETE CASCADE,
  "alias" text NOT NULL,
  "normalized_alias" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "competitor_aliases_ws_norm_uidx"
  ON "competitor_aliases" ("workspace_id", "normalized_alias");
CREATE INDEX IF NOT EXISTS "competitor_aliases_comp_idx"
  ON "competitor_aliases" ("competitor_id");

CREATE TABLE IF NOT EXISTS "supplier_records" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "account_id" text NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
  "competitor_id" text NOT NULL REFERENCES "competitors"("id") ON DELETE CASCADE,
  "product" text,
  "status" text DEFAULT 'possible_use' NOT NULL,
  "evidence_type" text DEFAULT 'supplier_mention' NOT NULL,
  "date_type" text DEFAULT 'unknown' NOT NULL,
  "effective_date" timestamp with time zone,
  "date_confidence" text DEFAULT 'unknown' NOT NULL,
  "extension_clause" text,
  "source_url" text,
  "source_publisher" text,
  "source_excerpt" text,
  "mention_kind" text,
  "rejection_reason" text,
  "idempotency_key" text,
  "version" integer DEFAULT 1 NOT NULL,
  "created_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "supplier_records_ws_comp_idx"
  ON "supplier_records" ("workspace_id", "competitor_id", "account_id");
CREATE INDEX IF NOT EXISTS "supplier_records_ws_date_idx"
  ON "supplier_records" ("workspace_id", "effective_date");
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_records_ws_idem_uidx"
  ON "supplier_records" ("workspace_id", "idempotency_key");

CREATE TABLE IF NOT EXISTS "supplier_reminders" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "supplier_record_id" text NOT NULL REFERENCES "supplier_records"("id") ON DELETE CASCADE,
  "record_version" integer NOT NULL,
  "account_id" text NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
  "competitor_id" text NOT NULL REFERENCES "competitors"("id") ON DELETE CASCADE,
  "event_type" text NOT NULL,
  "lead_days" integer NOT NULL,
  "remind_at" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'scheduled' NOT NULL,
  "idempotency_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "supplier_reminders_ws_idem_uidx"
  ON "supplier_reminders" ("workspace_id", "idempotency_key");
CREATE INDEX IF NOT EXISTS "supplier_reminders_record_idx"
  ON "supplier_reminders" ("supplier_record_id", "status");
