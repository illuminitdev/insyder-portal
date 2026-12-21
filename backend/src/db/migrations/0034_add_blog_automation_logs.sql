CREATE TABLE IF NOT EXISTS blog_automation_logs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger             TEXT NOT NULL DEFAULT 'cron' CHECK (trigger IN ('cron', 'manual')),
  feeds_checked       TEXT[] NOT NULL DEFAULT '{}',
  fetched_count       INT NOT NULL DEFAULT 0,
  duplicates_skipped  INT NOT NULL DEFAULT 0,
  scheduled_published INT NOT NULL DEFAULT 0,
  status              TEXT NOT NULL DEFAULT 'success',
  note                TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blog_automation_logs_created ON blog_automation_logs (created_at DESC);
