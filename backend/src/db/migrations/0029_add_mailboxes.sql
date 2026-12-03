CREATE TABLE IF NOT EXISTS "mailboxes" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL REFERENCES "tenants"("id"),
	"workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
	"provider" text NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"encrypted_credential" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"last_error" text,
	"last_checked_at" timestamp with time zone,
	"daily_limit" integer DEFAULT 40 NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"send_start_hour" integer DEFAULT 9 NOT NULL,
	"send_end_hour" integer DEFAULT 17 NOT NULL,
	"send_days" text DEFAULT '1,2,3,4,5' NOT NULL,
	"signature" text,
	"sync_cursor" text,
	"connected_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mailboxes_workspace_email_uidx" ON "mailboxes" USING btree ("workspace_id","email");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mailboxes_tenant_idx" ON "mailboxes" USING btree ("tenant_id");
