CREATE TABLE IF NOT EXISTS "free_resources" (
  "id" text PRIMARY KEY NOT NULL,
  "type" text NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "title" text NOT NULL,
  "description" text NOT NULL,
  "category" text,
  "cover_image_url" text,
  "file_name" text NOT NULL,
  "file_key" text NOT NULL,
  "file_size" integer NOT NULL,
  "mime_type" text NOT NULL,
  "form_heading" text,
  "form_fields_json" jsonb DEFAULT '[{"key":"name","label":"Full name","type":"text","required":true,"placeholder":"Jane Doe"},{"key":"email","label":"Work email","type":"email","required":true,"placeholder":"jane@company.com"},{"key":"company","label":"Company","type":"text","required":false,"placeholder":"Acme Cloud"},{"key":"role","label":"Role","type":"text","required":false,"placeholder":"VP Sales / SDR"}]'::jsonb NOT NULL,
  "status" text DEFAULT 'draft' NOT NULL,
  "download_count" integer DEFAULT 0 NOT NULL,
  "published_at" timestamp with time zone,
  "created_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "free_resources_status_type_idx"
  ON "free_resources" ("status", "type", "published_at");

CREATE TABLE IF NOT EXISTS "free_resource_requests" (
  "id" text PRIMARY KEY NOT NULL,
  "resource_id" text NOT NULL REFERENCES "free_resources"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "company" text,
  "role" text,
  "extra_fields_json" jsonb,
  "download_token" text NOT NULL UNIQUE,
  "email_sent" boolean DEFAULT false NOT NULL,
  "downloaded_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "free_resource_requests_res_idx"
  ON "free_resource_requests" ("resource_id", "created_at");

CREATE INDEX IF NOT EXISTS "free_resource_requests_email_idx"
  ON "free_resource_requests" ("email");
