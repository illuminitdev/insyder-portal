ALTER TABLE "blog_topics" DROP CONSTRAINT IF EXISTS "blog_topics_status_check";
ALTER TABLE "blog_topics" ADD CONSTRAINT "blog_topics_status_check"
  CHECK (status IN ('pending', 'approved', 'rejected', 'generating', 'generated', 'published', 'used', 'skipped'));
