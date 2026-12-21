CREATE TABLE IF NOT EXISTS "support_tickets" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id"),
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id"),
  "requester_user_id" text NOT NULL REFERENCES "users"("id"),
  "kind" text DEFAULT 'issue' NOT NULL,
  "target" text NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "subject" text NOT NULL,
  "inbox_unread" boolean DEFAULT true NOT NULL,
  "requester_unread" boolean DEFAULT false NOT NULL,
  "forwarded_by" text,
  "forwarded_at" timestamp with time zone,
  "last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_tickets_workspace_idx" ON "support_tickets" ("workspace_id", "status", "last_message_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_tickets_target_idx" ON "support_tickets" ("target", "status", "last_message_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_tickets_requester_idx" ON "support_tickets" ("requester_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "support_messages" (
  "id" text PRIMARY KEY NOT NULL,
  "ticket_id" text NOT NULL REFERENCES "support_tickets"("id"),
  "author_user_id" text NOT NULL,
  "side" text NOT NULL,
  "body" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_messages_ticket_idx" ON "support_messages" ("ticket_id", "created_at");
