import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { blogAutomationLogs, blogPosts, type BlogRunTrigger } from "../db/schema/index.js";
import { getBlogSettings, revalidateMarketingBlog } from "./blog.js";
import { importCuratedPostsFromRss } from "./blogRss.js";

async function recordRunLog(input: {
  trigger: BlogRunTrigger;
  feedsChecked: string[];
  fetchedCount: number;
  duplicatesSkipped: number;
  scheduledPublished: number;
  status: "success" | "skipped" | "error";
  note?: string;
}) {
  try {
    await getDb().insert(blogAutomationLogs).values({
      trigger: input.trigger,
      feedsChecked: input.feedsChecked,
      fetchedCount: input.fetchedCount,
      duplicatesSkipped: input.duplicatesSkipped,
      scheduledPublished: input.scheduledPublished,
      status: input.status,
      note: input.note ?? null,
    });
  } catch (err) {
    console.warn("[blog-automation] Failed to write run log:", err instanceof Error ? err.message : err);
  }
}

export async function listBlogAutomationLogs(limit = 50) {
  const db = getDb();
  const rows = await db
    .select()
    .from(blogAutomationLogs)
    .orderBy(desc(blogAutomationLogs.createdAt))
    .limit(limit);

  const [agg] = await db
    .select({
      totalRuns: sql<number>`count(*)::int`,
      cronRuns: sql<number>`count(*) filter (where ${blogAutomationLogs.trigger} = 'cron')::int`,
      manualRuns: sql<number>`count(*) filter (where ${blogAutomationLogs.trigger} = 'manual')::int`,
      totalFetched: sql<number>`coalesce(sum(${blogAutomationLogs.fetchedCount}), 0)::int`,
      totalDuplicates: sql<number>`coalesce(sum(${blogAutomationLogs.duplicatesSkipped}), 0)::int`,
    })
    .from(blogAutomationLogs);

  return {
    summary: {
      totalRuns: agg?.totalRuns ?? 0,
      cronRuns: agg?.cronRuns ?? 0,
      manualRuns: agg?.manualRuns ?? 0,
      totalFetched: agg?.totalFetched ?? 0,
      totalDuplicates: agg?.totalDuplicates ?? 0,
    },
    logs: rows.map((r) => ({
      id: r.id,
      trigger: r.trigger,
      feedsChecked: r.feedsChecked ?? [],
      fetchedCount: r.fetchedCount,
      duplicatesSkipped: r.duplicatesSkipped,
      scheduledPublished: r.scheduledPublished,
      status: r.status,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/**
 * Daily blog automation run (triggered by Vercel Cron or manually in Platform HQ):
 * 1. Check daily published count against configured dailyLimit.
 * 2. Publish due scheduled posts first (oldest first).
 * 3. Fill remaining daily slots from enabled RSS feeds.
 */
export async function runBlogAutomation(opts: {
  forceOne?: boolean;
  trigger?: BlogRunTrigger;
  feedId?: string;
} = {}): Promise<{
  publishedScheduled: number;
  generated: number;
  duplicatesSkipped: number;
  feedsChecked: string[];
  skippedReason?: string;
}> {
  const trigger: BlogRunTrigger = opts.trigger ?? "cron";
  const db = getDb();
  const settings = await getBlogSettings();
  const dailyLimit = Math.min(10, Math.max(1, settings.dailyLimit));
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const [todayCountRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(blogPosts)
    .where(and(eq(blogPosts.status, "published"), gte(blogPosts.publishedAt, dayStart)));

  let publishedToday = todayCountRow?.count ?? 0;
  if (publishedToday >= dailyLimit && !opts.forceOne) {
    await recordRunLog({
      trigger,
      feedsChecked: [],
      fetchedCount: 0,
      duplicatesSkipped: 0,
      scheduledPublished: 0,
      status: "skipped",
      note: "daily_limit_reached",
    });
    return {
      publishedScheduled: 0,
      generated: 0,
      duplicatesSkipped: 0,
      feedsChecked: [],
      skippedReason: "daily_limit_reached",
    };
  }

  let publishedScheduled = 0;

  // Publish any due scheduled posts first
  const duePosts = await db
    .select()
    .from(blogPosts)
    .where(and(eq(blogPosts.status, "scheduled"), lte(blogPosts.scheduledFor, now)))
    .orderBy(asc(blogPosts.scheduledFor));

  for (const post of duePosts) {
    if (publishedToday >= dailyLimit && !opts.forceOne) break;
    await db
      .update(blogPosts)
      .set({ status: "published", publishedAt: now, updatedAt: now })
      .where(eq(blogPosts.id, post.id));
    publishedToday++;
    publishedScheduled++;
    void revalidateMarketingBlog(post.slug);
  }

  if (publishedToday >= dailyLimit && !opts.forceOne) {
    await recordRunLog({
      trigger,
      feedsChecked: [],
      fetchedCount: 0,
      duplicatesSkipped: 0,
      scheduledPublished: publishedScheduled,
      status: "success",
      note: "published_scheduled_only",
    });
    return { publishedScheduled, generated: 0, duplicatesSkipped: 0, feedsChecked: [] };
  }

  // Fill remaining daily slots from enabled RSS feeds (1 slot on manual forceOne, or up to dailyLimit on cron)
  const slots = opts.forceOne ? 1 : Math.max(1, dailyLimit - publishedToday);
  const rssResult = await importCuratedPostsFromRss(slots, opts.feedId);

  await recordRunLog({
    trigger,
    feedsChecked: rssResult.feedsChecked,
    fetchedCount: rssResult.imported,
    duplicatesSkipped: rssResult.duplicatesSkipped,
    scheduledPublished: publishedScheduled,
    status: rssResult.imported > 0 || publishedScheduled > 0 ? "success" : "skipped",
    note: rssResult.imported === 0 && publishedScheduled === 0 ? "no_new_rss_items" : undefined,
  });

  return {
    publishedScheduled,
    generated: rssResult.imported,
    duplicatesSkipped: rssResult.duplicatesSkipped,
    feedsChecked: rssResult.feedsChecked,
  };
}
