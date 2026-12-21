ALTER TABLE blog_topics
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS secondary_keywords TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS relevance_reason TEXT,
  ADD COLUMN IF NOT EXISTS target_audience TEXT,
  ADD COLUMN IF NOT EXISTS search_intent TEXT,
  ADD COLUMN IF NOT EXISTS content_opportunity TEXT,
  ADD COLUMN IF NOT EXISTS relevance_score INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS supporting_urls TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS outline TEXT[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS blog_discovery_profile (
  id                  TEXT PRIMARY KEY DEFAULT 'default',
  website_name        TEXT NOT NULL DEFAULT 'Insyder',
  website_description TEXT NOT NULL DEFAULT 'Account intelligence and buying-signal platform for infrastructure and enterprise sales teams.',
  industry            TEXT NOT NULL DEFAULT 'B2B SaaS / Revenue & Account Intelligence',
  products_services   TEXT NOT NULL DEFAULT 'Buying-signal discovery, qualification briefs, contact profiling, CRM sync, and partner handoffs.',
  target_audience     TEXT NOT NULL DEFAULT 'Sales Leaders, SDRs & AEs, Researchers, RevOps, Agencies & MSPs, Channel Partners',
  primary_keywords    TEXT[] NOT NULL DEFAULT ARRAY['buying signals', 'account intelligence', 'infrastructure sales', 'sales qualification', 'outbound'],
  secondary_keywords  TEXT[] NOT NULL DEFAULT ARRAY['data center expansion', 'contact profiling', 'revops', 'crm sync', 'partner handoffs'],
  categories          TEXT[] NOT NULL DEFAULT ARRAY['Infrastructure', 'Playbooks', 'RevOps', 'Outreach', 'Cloud & Enterprise'],
  geography           TEXT NOT NULL DEFAULT 'Global (UK, US, Europe)',
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO blog_discovery_profile (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

DROP TABLE IF EXISTS blog_rss_feeds;
ALTER TABLE blog_posts DROP COLUMN IF EXISTS source_url;
