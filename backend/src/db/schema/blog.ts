import { boolean, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const blogPostStatuses = ["draft", "scheduled", "published", "archived"] as const;
export type BlogPostStatus = (typeof blogPostStatuses)[number];

export const blogPostSources = ["manual", "automated"] as const;
export type BlogPostSource = (typeof blogPostSources)[number];

export const blogTopicStatuses = ["pending", "used", "skipped"] as const;
export type BlogTopicStatus = (typeof blogTopicStatuses)[number];

export const blogRunTriggers = ["cron", "manual"] as const;
export type BlogRunTrigger = (typeof blogRunTriggers)[number];

/** Public blog articles served to the marketing site and managed in Platform HQ. */
export const blogPosts = pgTable(
  "blog_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    excerpt: text("excerpt").notNull(),
    contentMd: text("content_md").notNull(),
    coverImageUrl: text("cover_image_url"),
    authorName: text("author_name").notNull().default("Insyder Team"),
    authorRole: text("author_role"),
    category: text("category"),
    tags: text("tags").array().notNull().default([]),
    readingTimeMin: integer("reading_time_min").notNull().default(4),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
    status: text("status").notNull().$type<BlogPostStatus>().default("draft"),
    source: text("source").notNull().$type<BlogPostSource>().default("manual"),
    sourceUrl: text("source_url"),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_blog_posts_published").on(t.status, t.publishedAt),
    index("idx_blog_posts_scheduled").on(t.status, t.scheduledFor),
  ],
);

/** Topic queue for the twice-daily automated blog publisher. */
export const blogTopics = pgTable("blog_topics", {
  id: uuid("id").primaryKey().defaultRandom(),
  topic: text("topic").notNull(),
  targetKeyword: text("target_keyword"),
  category: text("category"),
  angle: text("angle"),
  priority: integer("priority").notNull().default(0),
  status: text("status").notNull().$type<BlogTopicStatus>().default("pending"),
  usedPostId: uuid("used_post_id").references(() => blogPosts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Single-row settings for blog automation (auto-publish vs draft review, daily cap). */
export const blogSettings = pgTable("blog_settings", {
  id: text("id").primaryKey().default("default"),
  autoPublish: boolean("auto_publish").notNull().default(false),
  dailyLimit: integer("daily_limit").notNull().default(2),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** External RSS/Atom feeds used as a curated content source for daily blog posts. */
export const blogRssFeeds = pgTable("blog_rss_feeds", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  url: text("url").notNull().unique(),
  category: text("category"),
  enabled: boolean("enabled").notNull().default(true),
  lastFetchedAt: timestamp("last_fetched_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Execution log for both scheduled cron runs and manual "Run automation now" clicks. */
export const blogAutomationLogs = pgTable(
  "blog_automation_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trigger: text("trigger").notNull().$type<BlogRunTrigger>().default("cron"),
    feedsChecked: text("feeds_checked").array().notNull().default([]),
    fetchedCount: integer("fetched_count").notNull().default(0),
    duplicatesSkipped: integer("duplicates_skipped").notNull().default(0),
    scheduledPublished: integer("scheduled_published").notNull().default(0),
    status: text("status").notNull().default("success"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_blog_automation_logs_created").on(t.createdAt)],
);
