import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { blogAutomationLogs, blogPosts, blogTopics, type BlogRunTrigger } from "../db/schema/index.js";
import { getBlogSettings, revalidateMarketingBlog } from "./blog.js";
import { generateFromPendingTopics } from "./blogTopicsAi.js";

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
 * 2. Publish due scheduled posts (oldest first) up to dailyLimit.
 * 3. On scheduled cron runs, ONLY publish scheduled posts (never auto-discover or auto-generate
 *    from unapproved topics). Manual runs (`trigger === "manual"`) may still fill a slot from
 *    pending/approved topics if requested.
 */
export async function runBlogAutomation(opts: {
  forceOne?: boolean;
  trigger?: BlogRunTrigger;
} = {}): Promise<{
  publishedScheduled: number;
  generated: number;
  topicsUsed: string[];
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
      topicsUsed: [],
      skippedReason: "daily_limit_reached",
    };
  }

  let publishedScheduled = 0;

  // Publish any due scheduled posts first (any post scheduled for today's date or earlier)
  const dayEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
  const duePosts = await db
    .select()
    .from(blogPosts)
    .where(and(eq(blogPosts.status, "scheduled"), lte(blogPosts.scheduledFor, dayEnd)))
    .orderBy(asc(blogPosts.scheduledFor));

  for (const post of duePosts) {
    if (publishedToday >= dailyLimit && !opts.forceOne) break;
    await db
      .update(blogPosts)
      .set({ status: "published", publishedAt: now, updatedAt: now })
      .where(eq(blogPosts.id, post.id));
    await db
      .update(blogTopics)
      .set({ status: "published" })
      .where(eq(blogTopics.usedPostId, post.id));
    publishedToday++;
    publishedScheduled++;
    void revalidateMarketingBlog(post.slug);
  }

  // Publish approved blog posts (oldest first) into any remaining dailyLimit slots
  if (publishedToday < dailyLimit || opts.forceOne) {
    const approvedPosts = await db
      .select()
      .from(blogPosts)
      .where(eq(blogPosts.status, "approved"))
      .orderBy(asc(blogPosts.createdAt));

    for (const post of approvedPosts) {
      if (publishedToday >= dailyLimit && !opts.forceOne) break;
      await db
        .update(blogPosts)
        .set({ status: "published", publishedAt: now, updatedAt: now })
        .where(eq(blogPosts.id, post.id));
      await db
        .update(blogTopics)
        .set({ status: "published" })
        .where(eq(blogTopics.usedPostId, post.id));
      publishedToday++;
      publishedScheduled++;
      void revalidateMarketingBlog(post.slug);
      if (opts.forceOne) break;
    }
  }

  if (publishedToday >= dailyLimit && !opts.forceOne) {
    await recordRunLog({
      trigger,
      feedsChecked: [],
      fetchedCount: 0,
      duplicatesSkipped: 0,
      scheduledPublished: publishedScheduled,
      status: "success",
      note: "published_scheduled_and_approved",
    });
    return { publishedScheduled, generated: 0, topicsUsed: [] };
  }

  if (trigger === "cron") {
    await recordRunLog({
      trigger,
      feedsChecked: [],
      fetchedCount: 0,
      duplicatesSkipped: 0,
      scheduledPublished: publishedScheduled,
      status: publishedScheduled > 0 ? "success" : "skipped",
      note: publishedScheduled > 0 ? "published_scheduled_and_approved" : "no_approved_or_scheduled_posts",
    });
    return {
      publishedScheduled,
      generated: 0,
      topicsUsed: [],
      ...(publishedScheduled === 0 ? { skippedReason: "no_approved_or_scheduled_posts" } : {}),
    };
  }

  // Manual trigger: generate original AI articles from approved/pending topics
  const slots = opts.forceOne ? 1 : Math.max(1, dailyLimit - publishedToday);
  const res = await generateFromPendingTopics(slots);

  await recordRunLog({
    trigger,
    feedsChecked: res.topicsUsed,
    fetchedCount: res.generated,
    duplicatesSkipped: 0,
    scheduledPublished: publishedScheduled,
    status: res.generated > 0 || publishedScheduled > 0 ? "success" : "skipped",
    note: res.generated === 0 && publishedScheduled === 0 ? "no_approved_topics" : undefined,
  });

  return {
    publishedScheduled,
    generated: res.generated,
    topicsUsed: res.topicsUsed,
    ...(res.generated === 0 && publishedScheduled === 0 ? { skippedReason: "no_approved_topics" } : {}),
  };
}
