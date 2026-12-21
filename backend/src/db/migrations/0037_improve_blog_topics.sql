ALTER TABLE "blog_topics" ADD COLUMN IF NOT EXISTS "score_breakdown" jsonb;
ALTER TABLE "blog_topics" ADD COLUMN IF NOT EXISTS "research_sources" jsonb;
ALTER TABLE "blog_discovery_profile" ADD COLUMN IF NOT EXISTS "included_keywords" text[] DEFAULT '{}'::text[] NOT NULL;
ALTER TABLE "blog_discovery_profile" ADD COLUMN IF NOT EXISTS "excluded_keywords" text[] DEFAULT '{}'::text[] NOT NULL;
