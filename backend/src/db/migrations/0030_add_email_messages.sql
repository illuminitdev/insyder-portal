ALTER TABLE "mailboxes" ADD COLUMN IF NOT EXISTS "last_synced_at" timestamp with time zone;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL REFERENCES "tenants"("id"),
	"workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
	"account_id" text NOT NULL REFERENCES "accounts"("id"),
	"contact_id" text REFERENCES "contacts"("id") ON DELETE SET NULL,
	"mailbox_id" text REFERENCES "mailboxes"("id") ON DELETE SET NULL,
	"draft_id" text REFERENCES "drafts"("id") ON DELETE SET NULL,
	"parent_id" text,
	"direction" text NOT NULL,
	"kind" text DEFAULT 'email' NOT NULL,
	"status" text NOT NULL,
	"from_email" text NOT NULL,
	"from_name" text,
	"to_email" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body_text" text DEFAULT '' NOT NULL,
	"snippet" text DEFAULT '' NOT NULL,
	"provider_message_id" text NOT NULL,
	"thread_id" text,
	"internet_message_id" text,
	"sent_by_user_id" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_messages_account_idx" ON "email_messages" USING btree ("account_id","occurred_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_messages_mailbox_thread_idx" ON "email_messages" USING btree ("mailbox_id","thread_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_messages_workspace_idx" ON "email_messages" USING btree ("workspace_id","direction","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "email_messages_provider_uidx" ON "email_messages" USING btree ("mailbox_id","provider_message_id");
