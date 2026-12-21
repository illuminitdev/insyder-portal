CREATE TABLE IF NOT EXISTS blog_posts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            TEXT NOT NULL UNIQUE,
  title           TEXT NOT NULL,
  excerpt         TEXT NOT NULL,
  content_md      TEXT NOT NULL,
  cover_image_url TEXT,
  author_name     TEXT NOT NULL DEFAULT 'Insyder Team',
  author_role     TEXT,
  category        TEXT,
  tags            TEXT[] NOT NULL DEFAULT '{}',
  reading_time_min INT NOT NULL DEFAULT 4,
  seo_title       TEXT,
  seo_description TEXT,
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'published', 'archived')),
  source          TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'automated')),
  scheduled_for   TIMESTAMPTZ,
  published_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blog_posts_published ON blog_posts (status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_blog_posts_scheduled ON blog_posts (status, scheduled_for) WHERE status = 'scheduled';

CREATE TABLE IF NOT EXISTS blog_topics (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic          TEXT NOT NULL,
  target_keyword TEXT,
  category       TEXT,
  angle          TEXT,
  priority       INT NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'used', 'skipped')),
  used_post_id   UUID REFERENCES blog_posts(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS blog_settings (
  id           TEXT PRIMARY KEY DEFAULT 'default',
  auto_publish BOOLEAN NOT NULL DEFAULT false,
  daily_limit  INT NOT NULL DEFAULT 2,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO blog_settings (id, auto_publish, daily_limit)
VALUES ('default', false, 2)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE blog_posts
  ADD COLUMN IF NOT EXISTS source_url TEXT;

CREATE INDEX IF NOT EXISTS idx_blog_posts_source_url ON blog_posts (source_url) WHERE source_url IS NOT NULL;

CREATE TABLE IF NOT EXISTS blog_rss_feeds (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  url             TEXT NOT NULL UNIQUE,
  category        TEXT,
  enabled         BOOLEAN NOT NULL DEFAULT true,
  last_fetched_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
