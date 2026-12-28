import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const blogPostStatuses = ["draft", "approved", "scheduled", "published", "archived"] as const;
export type BlogPostStatus = (typeof blogPostStatuses)[number];

export const blogPostSources = ["manual", "automated"] as const;
export type BlogPostSource = (typeof blogPostSources)[number];

export const blogTopicStatuses = [
  "pending",
  "approved",
  "rejected",
  "generating",
  "generated",
  "published",
  "used",
  "skipped",
] as const;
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
    seoMeta: jsonb("seo_meta").$type<Record<string, unknown>>(),
    researchSources: jsonb("research_sources").$type<Array<Record<string, unknown>>>(),
    qualityReview: jsonb("quality_review").$type<Record<string, unknown>>(),
    status: text("status").notNull().$type<BlogPostStatus>().default("draft"),
    source: text("source").notNull().$type<BlogPostSource>().default("manual"),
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

/** Topic queue for AI-powered topic discovery and blog generation. */
export const blogTopics = pgTable("blog_topics", {
  id: uuid("id").primaryKey().defaultRandom(),
  topic: text("topic").notNull(),
  description: text("description"),
  targetKeyword: text("target_keyword"),
  secondaryKeywords: text("secondary_keywords").array().notNull().default([]),
  category: text("category"),
  angle: text("angle"),
  relevanceReason: text("relevance_reason"),
  targetAudience: text("target_audience"),
  searchIntent: text("search_intent"),
  contentOpportunity: text("content_opportunity"),
  relevanceScore: integer("relevance_score").notNull().default(0),
  scoreBreakdown: jsonb("score_breakdown").$type<{
    nicheRelevance: number;
    audienceRelevance: number;
    serviceRelevance: number;
    contentOpportunity: number;
    researchQuality: number;
  }>(),
  supportingUrls: text("supporting_urls").array().notNull().default([]),
  researchSources: jsonb("research_sources").$type<
    Array<{
      title: string;
      url: string;
      publisher?: string | null;
      publishedDate?: string | null;
      snippet?: string;
    }>
  >(),
  outline: text("outline").array().notNull().default([]),
  priority: integer("priority").notNull().default(0),
  status: text("status").notNull().$type<BlogTopicStatus>().default("pending"),
  usedPostId: uuid("used_post_id").references(() => blogPosts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Configurable business/SEO profile used by Exa & Gemini for AI topic discovery. */
export const blogDiscoveryProfile = pgTable("blog_discovery_profile", {
  id: text("id").primaryKey().default("default"),
  websiteName: text("website_name").notNull().default("Insyder"),
  websiteDescription: text("website_description")
    .notNull()
    .default(
      "Account intelligence and buying-signal platform that helps infrastructure and enterprise sales teams spot accounts showing buying signals, build evidence-backed qualification briefs, and coordinate SDR outreach and partner handoffs.",
    ),
  industry: text("industry").notNull().default("B2B SaaS / Revenue & Account Intelligence for Infrastructure Sales"),
  productsServices: text("products_services")
    .notNull()
    .default(
      "Buying-signal discovery, account intelligence briefs, stakeholder & contact profiling, sales acceptance workflows, CRM sync (HubSpot & Salesforce), and channel partner handoffs.",
    ),
  targetAudience: text("target_audience")
    .notNull()
    .default("VP of Sales, Sales Leaders, SDRs & AEs, Account Researchers, RevOps Teams, Agencies & MSPs, Channel Partners"),
  primaryKeywords: text("primary_keywords")
    .array()
    .notNull()
    .default(["buying signals", "account intelligence", "infrastructure sales", "sales qualification", "outbound"]),
  secondaryKeywords: text("secondary_keywords")
    .array()
    .notNull()
    .default(["data center expansion", "contact profiling", "revops", "crm sync", "partner handoffs"]),
  includedKeywords: text("included_keywords").array().notNull().default([]),
  excludedKeywords: text("excluded_keywords").array().notNull().default([]),
  categories: text("categories")
    .array()
    .notNull()
    .default(["Infrastructure", "Playbooks", "RevOps", "Outreach", "Cloud & Enterprise"]),
  geography: text("geography").notNull().default("Global (UK, US, Europe)"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Single-row settings for blog automation (auto-publish vs draft review, daily cap). */
export const blogSettings = pgTable("blog_settings", {
  id: text("id").primaryKey().default("default"),
  autoPublish: boolean("auto_publish").notNull().default(false),
  dailyLimit: integer("daily_limit").notNull().default(2),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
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
