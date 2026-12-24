CREATE TABLE IF NOT EXISTS "committee_roles" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "opportunity_id" text NOT NULL REFERENCES "predictive_opportunities"("id") ON DELETE CASCADE,
  "account_id" text NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
  "role_key" text NOT NULL,
  "role_label" text NOT NULL,
  "required" boolean DEFAULT true NOT NULL,
  "status" text DEFAULT 'missing' NOT NULL,
  "gap_reason" text,
  "updated_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "committee_roles_opp_key_uidx"
  ON "committee_roles" ("opportunity_id", "role_key");
CREATE INDEX IF NOT EXISTS "committee_roles_ws_idx"
  ON "committee_roles" ("workspace_id", "opportunity_id");

CREATE TABLE IF NOT EXISTS "committee_members" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "opportunity_id" text NOT NULL REFERENCES "predictive_opportunities"("id") ON DELETE CASCADE,
  "account_id" text NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
  "contact_id" text REFERENCES "contacts"("id") ON DELETE SET NULL,
  "person_name" text NOT NULL,
  "person_title" text,
  "role_key" text NOT NULL,
  "status" text DEFAULT 'suggested' NOT NULL,
  "responsibilities" text,
  "priorities" text,
  "influence" text DEFAULT 'unknown' NOT NULL,
  "influence_rationale" text,
  "last_interaction_at" timestamp with time zone,
  "next_action" text,
  "evidence_ids_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "source_date" timestamp with time zone,
  "human_locked" boolean DEFAULT false NOT NULL,
  "verified_by" text,
  "verified_at" timestamp with time zone,
  "verification_note" text,
  "employer_changed" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "committee_members_opp_idx"
  ON "committee_members" ("opportunity_id", "role_key");
CREATE INDEX IF NOT EXISTS "committee_members_contact_idx"
  ON "committee_members" ("contact_id");

CREATE TABLE IF NOT EXISTS "committee_relationships" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "opportunity_id" text NOT NULL REFERENCES "predictive_opportunities"("id") ON DELETE CASCADE,
  "from_member_id" text NOT NULL REFERENCES "committee_members"("id") ON DELETE CASCADE,
  "to_member_id" text NOT NULL REFERENCES "committee_members"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "confidence" text DEFAULT 'hypothesis' NOT NULL,
  "evidence_ids_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "note" text,
  "created_by" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "committee_rel_opp_idx"
  ON "committee_relationships" ("opportunity_id");
