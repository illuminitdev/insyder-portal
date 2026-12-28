CREATE TABLE IF NOT EXISTS "signal_opportunities" (
  "evidence_id" text PRIMARY KEY NOT NULL REFERENCES "evidence"("id") ON DELETE CASCADE,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "input_hash" text NOT NULL,
  "result_json" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "signal_opportunities_ws_idx"
  ON "signal_opportunities" ("workspace_id");
