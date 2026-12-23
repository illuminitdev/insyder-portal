ALTER TABLE "free_resource_requests" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'new' NOT NULL;
ALTER TABLE "free_resource_requests" ADD COLUMN IF NOT EXISTS "notes" text;
ALTER TABLE "free_resource_requests" ADD COLUMN IF NOT EXISTS "updated_by" text;
ALTER TABLE "free_resource_requests" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;

CREATE INDEX IF NOT EXISTS "free_resource_requests_status_idx"
  ON "free_resource_requests" ("status", "created_at");
