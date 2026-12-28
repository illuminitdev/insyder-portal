import { and, arrayContains, arrayOverlaps, asc, desc, eq, ilike, inArray, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { getEnv, marketingSiteUrl } from "../config/env.js";
import { getDb } from "../db/client.js";
import {
  blogDiscoveryProfile,
  blogPosts,
  blogSettings,
  blogTopics,
  type BlogPostSource,
  type BlogPostStatus,
  type BlogTopicStatus,
} from "../db/schema/index.js";
import { conflict, notFound } from "../utils/errors.js";

/** Converts a title into a URL-safe slug. */
export function slugifyBlogTitle(raw: string): string {
  const s = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || `post-${Date.now()}`;
}

/** Estimates reading time in minutes at ~200 words/minute, minimum 1 min. */
export function computeReadingTimeMin(markdown: string): number {
  const words = markdown.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

/** Notifies the marketing site to purge its ISR blog cache. Best-effort, never throws. */
export async function revalidateMarketingBlog(slug?: string): Promise<void> {
  const env = getEnv();
  const secret = env.BLOG_REVALIDATE_SECRET.trim();
  const site = marketingSiteUrl().replace(/\/+$/, "");
  if (!secret || !site) return;

  try {
    const res = await fetch(`${site}/api/blog/revalidate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-revalidate-secret": secret,
      },
      body: JSON.stringify(slug ? { slug } : {}),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      console.warn(`[blog] Revalidate failed (${res.status}) for ${site}/api/blog/revalidate`);
    }
  } catch (err) {
    console.warn("[blog] Revalidate request failed:", err instanceof Error ? err.message : err);
  }
}

function toSummary(row: typeof blogPosts.$inferSelect) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    coverImageUrl: row.coverImageUrl,
    authorName: row.authorName,
    authorRole: row.authorRole,
    category: row.category,
    tags: row.tags ?? [],
    readingTimeMin: row.readingTimeMin,
    publishedAt: (row.publishedAt ?? row.createdAt).toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toAdminPost(row: typeof blogPosts.$inferSelect) {
  return {
    ...toSummary(row),
    contentMd: row.contentMd,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    seoMeta: row.seoMeta ?? null,
    researchSources: row.researchSources ?? null,
    qualityReview: row.qualityReview ?? null,
    status: row.status,
    source: row.source,
    scheduledFor: row.scheduledFor ? row.scheduledFor.toISOString() : null,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

// ── Public Read API ──────────────────────────────────────────────────────────

export async function listPublicBlogPosts(opts: { page: number; limit: number; tag?: string }) {
  const db = getDb();
  const page = Math.max(1, opts.page);
  const limit = Math.min(50, Math.max(1, opts.limit));
  const now = new Date();

  const publishedCond = and(eq(blogPosts.status, "published"), lte(blogPosts.publishedAt, now));
  const where = opts.tag?.trim()
    ? and(publishedCond, arrayContains(blogPosts.tags, [opts.tag.trim()]))
    : publishedCond;

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(blogPosts)
    .where(where);

  const total = countRow?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;

  const rows = await db
    .select()
    .from(blogPosts)
    .where(where)
    .orderBy(desc(blogPosts.publishedAt), desc(blogPosts.createdAt))
    .limit(limit)
    .offset(offset);

  // Collect distinct tags across all published posts for filter chips
  const tagRows = await db
    .select({ tag: sql<string>`distinct unnest(${blogPosts.tags})` })
    .from(blogPosts)
    .where(publishedCond);

  const tags = tagRows
    .map((r) => r.tag)
    .filter((t): t is string => Boolean(t))
    .sort((a, b) => a.localeCompare(b));

  return {
    posts: rows.map(toSummary),
    total,
    page,
    totalPages,
    tags,
  };
}

export async function getPublicBlogPostBySlug(slug: string) {
  const db = getDb();
  const now = new Date();
  const [post] = await db
    .select()
    .from(blogPosts)
    .where(and(eq(blogPosts.slug, slug), eq(blogPosts.status, "published"), lte(blogPosts.publishedAt, now)))
    .limit(1);

  if (!post) throw notFound("Blog post not found");

  // Up to 3 recent published posts sharing a tag or category
  const relatedConds = [];
  if (post.tags.length > 0) {
    relatedConds.push(arrayOverlaps(blogPosts.tags, post.tags));
  }
  if (post.category) {
    relatedConds.push(eq(blogPosts.category, post.category));
  }

  let relatedRows: (typeof blogPosts.$inferSelect)[] = [];
  if (relatedConds.length > 0) {
    relatedRows = await db
      .select()
      .from(blogPosts)
      .where(
        and(
          eq(blogPosts.status, "published"),
          lte(blogPosts.publishedAt, now),
          ne(blogPosts.id, post.id),
          or(...relatedConds),
        ),
      )
      .orderBy(desc(blogPosts.publishedAt))
      .limit(3);
  }

  // Fill with latest published posts if fewer than 3 matched
  if (relatedRows.length < 3) {
    const excludeIds = [post.id, ...relatedRows.map((r) => r.id)];
    const extra = await db
      .select()
      .from(blogPosts)
      .where(
        and(
          eq(blogPosts.status, "published"),
          lte(blogPosts.publishedAt, now),
          notInArray(blogPosts.id, excludeIds),
        ),
      )
      .orderBy(desc(blogPosts.publishedAt))
      .limit(3 - relatedRows.length);
    relatedRows = [...relatedRows, ...extra];
  }

  return {
    ...toSummary(post),
    contentMd: post.contentMd,
    seoTitle: post.seoTitle,
    seoDescription: post.seoDescription,
    relatedPosts: relatedRows.map(toSummary),
  };
}

export async function listPublicBlogSlugs() {
  const db = getDb();
  const now = new Date();
  const rows = await db
    .select({ slug: blogPosts.slug, updatedAt: blogPosts.updatedAt })
    .from(blogPosts)
    .where(and(eq(blogPosts.status, "published"), lte(blogPosts.publishedAt, now)))
    .orderBy(desc(blogPosts.publishedAt));

  return {
    slugs: rows.map((r) => ({ slug: r.slug, updatedAt: r.updatedAt.toISOString() })),
  };
}

// ── Admin Blog Posts ─────────────────────────────────────────────────────────

export async function listAdminBlogPosts(opts: {
  status?: BlogPostStatus;
  source?: BlogPostSource;
  search?: string;
}) {
  const db = getDb();
  const conds = [];
  if (opts.status) conds.push(eq(blogPosts.status, opts.status));
  if (opts.source) conds.push(eq(blogPosts.source, opts.source));
  if (opts.search?.trim()) {
    const q = `%${opts.search.trim()}%`;
    conds.push(or(ilike(blogPosts.title, q), ilike(blogPosts.slug, q)));
  }

  const rows = await db
    .select()
    .from(blogPosts)
    .where(conds.length > 0 ? and(...conds) : undefined)
    .orderBy(desc(blogPosts.updatedAt), desc(blogPosts.createdAt));

  const allStatuses = await db
    .select({ status: blogPosts.status, count: sql<number>`count(*)::int` })
    .from(blogPosts)
    .groupBy(blogPosts.status);

  const counts = { draft: 0, approved: 0, scheduled: 0, published: 0, archived: 0 };
  for (const r of allStatuses) {
    if (r.status in counts) counts[r.status as BlogPostStatus] = r.count;
  }

  return { posts: rows.map(toAdminPost), counts };
}

export type AdminBlogPostInput = {
  title: string;
  slug?: string;
  excerpt: string;
  contentMd: string;
  coverImageUrl?: string | null;
  authorName?: string;
  authorRole?: string | null;
  category?: string | null;
  tags?: string[];
  seoTitle?: string | null;
  seoDescription?: string | null;
  status: BlogPostStatus;
  source?: BlogPostSource;
  scheduledFor?: string | null;
};

export async function createAdminBlogPost(input: AdminBlogPostInput) {
  const db = getDb();
  const slug = slugifyBlogTitle(input.slug?.trim() || input.title);
  const [dup] = await db.select({ id: blogPosts.id }).from(blogPosts).where(eq(blogPosts.slug, slug)).limit(1);
  if (dup) throw conflict(`A post with slug "${slug}" already exists.`);

  const now = new Date();
  const publishedAt = input.status === "published" ? now : null;
  const scheduledFor =
    input.status === "scheduled" && input.scheduledFor ? new Date(input.scheduledFor) : null;

  const [created] = await db
    .insert(blogPosts)
    .values({
      slug,
      title: input.title.trim(),
      excerpt: input.excerpt.trim(),
      contentMd: input.contentMd,
      coverImageUrl: input.coverImageUrl?.trim() || null,
      authorName: input.authorName?.trim() || "Insyder Team",
      authorRole: input.authorRole?.trim() || null,
      category: input.category?.trim() || null,
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      readingTimeMin: computeReadingTimeMin(input.contentMd),
      seoTitle: input.seoTitle?.trim() || null,
      seoDescription: input.seoDescription?.trim() || null,
      status: input.status,
      source: input.source ?? "manual",
      scheduledFor,
      publishedAt,
      updatedAt: now,
    })
    .returning();

  if (created!.status === "published") {
    void revalidateMarketingBlog(created!.slug);
  }
  return toAdminPost(created!);
}

export async function updateAdminBlogPost(id: string, input: Partial<AdminBlogPostInput>) {
  const db = getDb();
  const [existing] = await db.select().from(blogPosts).where(eq(blogPosts.id, id)).limit(1);
  if (!existing) throw notFound("Blog post not found");

  const nextSlug = input.slug !== undefined ? slugifyBlogTitle(input.slug || existing.title) : existing.slug;
  if (nextSlug !== existing.slug) {
    const [dup] = await db
      .select({ id: blogPosts.id })
      .from(blogPosts)
      .where(and(eq(blogPosts.slug, nextSlug), ne(blogPosts.id, id)))
      .limit(1);
    if (dup) throw conflict(`A post with slug "${nextSlug}" already exists.`);
  }

  const nextStatus = input.status ?? existing.status;
  const nextContent = input.contentMd ?? existing.contentMd;
  const now = new Date();

  let nextPublishedAt = existing.publishedAt;
  if (nextStatus === "published" && !existing.publishedAt) {
    nextPublishedAt = now;
  }

  let nextScheduledFor = existing.scheduledFor;
  if (nextStatus === "scheduled") {
    nextScheduledFor = input.scheduledFor ? new Date(input.scheduledFor) : existing.scheduledFor;
  } else if (input.status !== undefined) {
    nextScheduledFor = null;
  }

  const [updated] = await db
    .update(blogPosts)
    .set({
      slug: nextSlug,
      title: input.title !== undefined ? input.title.trim() : existing.title,
      excerpt: input.excerpt !== undefined ? input.excerpt.trim() : existing.excerpt,
      contentMd: nextContent,
      coverImageUrl: input.coverImageUrl !== undefined ? input.coverImageUrl?.trim() || null : existing.coverImageUrl,
      authorName: input.authorName !== undefined ? input.authorName.trim() || "Insyder Team" : existing.authorName,
      authorRole: input.authorRole !== undefined ? input.authorRole?.trim() || null : existing.authorRole,
      category: input.category !== undefined ? input.category?.trim() || null : existing.category,
      tags: input.tags !== undefined ? input.tags.map((t) => t.trim()).filter(Boolean) : existing.tags,
      readingTimeMin: computeReadingTimeMin(nextContent),
      seoTitle: input.seoTitle !== undefined ? input.seoTitle?.trim() || null : existing.seoTitle,
      seoDescription:
        input.seoDescription !== undefined ? input.seoDescription?.trim() || null : existing.seoDescription,
      status: nextStatus,
      scheduledFor: nextScheduledFor,
      publishedAt: nextPublishedAt,
      updatedAt: now,
    })
    .where(eq(blogPosts.id, id))
    .returning();

  if (existing.status === "published" || updated!.status === "published") {
    void revalidateMarketingBlog(updated!.slug);
  }
  if (updated!.status === "published") {
    await db
      .update(blogTopics)
      .set({ status: "published" })
      .where(eq(blogTopics.usedPostId, id));
  }
  return toAdminPost(updated!);
}

export async function deleteAdminBlogPost(id: string) {
  const db = getDb();
  const [existing] = await db.select().from(blogPosts).where(eq(blogPosts.id, id)).limit(1);
  if (!existing) throw notFound("Blog post not found");

  await db.delete(blogPosts).where(eq(blogPosts.id, id));
  if (existing.status === "published") {
    void revalidateMarketingBlog(existing.slug);
  }
  return { deleted: true };
}

// ── Admin Blog Topics & Settings ─────────────────────────────────────────────

function normalizeTopicStatus(raw: BlogTopicStatus, linkedPostStatus?: BlogPostStatus | null): BlogTopicStatus {
  if (linkedPostStatus === "published" || raw === "published") return "published";
  if (raw === "used") return "generated";
  if (raw === "skipped") return "rejected";
  return raw;
}

function toTopicDto(
  r: typeof blogTopics.$inferSelect,
  linkedPost?: { id: string; title: string; slug: string; status: BlogPostStatus; qualityScore: number | null } | null,
) {
  return {
    id: r.id,
    topic: r.topic,
    description: r.description,
    targetKeyword: r.targetKeyword,
    secondaryKeywords: r.secondaryKeywords ?? [],
    category: r.category,
    angle: r.angle,
    relevanceReason: r.relevanceReason,
    targetAudience: r.targetAudience,
    searchIntent: r.searchIntent,
    contentOpportunity: r.contentOpportunity,
    relevanceScore: r.relevanceScore,
    scoreBreakdown: r.scoreBreakdown ?? null,
    supportingUrls: r.supportingUrls ?? [],
    researchSources: r.researchSources ?? [],
    outline: r.outline ?? [],
    priority: r.priority,
    status: normalizeTopicStatus(r.status, linkedPost?.status ?? null),
    usedPostId: r.usedPostId,
    usedPost: linkedPost ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function listBlogTopics() {
  const db = getDb();
  const rows = await db
    .select()
    .from(blogTopics)
    .orderBy(desc(blogTopics.createdAt));

  const postIds = rows.map((r) => r.usedPostId).filter((id): id is string => Boolean(id));
  const postMap = new Map<
    string,
    { id: string; title: string; slug: string; status: BlogPostStatus; qualityScore: number | null }
  >();
  if (postIds.length > 0) {
    const linked = await db
      .select({
        id: blogPosts.id,
        title: blogPosts.title,
        slug: blogPosts.slug,
        status: blogPosts.status,
        qualityReview: blogPosts.qualityReview,
      })
      .from(blogPosts)
      .where(inArray(blogPosts.id, postIds));
    for (const p of linked) {
      const qr = p.qualityReview as { overallScore?: number } | null;
      postMap.set(p.id, {
        id: p.id,
        title: p.title,
        slug: p.slug,
        status: p.status,
        qualityScore: typeof qr?.overallScore === "number" ? qr.overallScore : null,
      });
    }
  }

  return {
    topics: rows.map((r) => toTopicDto(r, r.usedPostId ? postMap.get(r.usedPostId) ?? null : null)),
  };
}

export async function createBlogTopic(input: {
  topic: string;
  description?: string | null;
  targetKeyword?: string | null;
  secondaryKeywords?: string[];
  category?: string | null;
  angle?: string | null;
  relevanceReason?: string | null;
  targetAudience?: string | null;
  searchIntent?: string | null;
  contentOpportunity?: string | null;
  relevanceScore?: number;
  scoreBreakdown?: {
    nicheRelevance: number;
    audienceRelevance: number;
    serviceRelevance: number;
    contentOpportunity: number;
    researchQuality: number;
  } | null;
  supportingUrls?: string[];
  researchSources?: Array<{
    title: string;
    url: string;
    publisher?: string | null;
    publishedDate?: string | null;
    snippet?: string;
  }> | null;
  outline?: string[];
  priority?: number;
}) {
  const db = getDb();
  const [created] = await db
    .insert(blogTopics)
    .values({
      topic: input.topic.trim(),
      description: input.description?.trim() || null,
      targetKeyword: input.targetKeyword?.trim() || null,
      secondaryKeywords: input.secondaryKeywords ?? [],
      category: input.category?.trim() || null,
      angle: input.angle?.trim() || null,
      relevanceReason: input.relevanceReason?.trim() || null,
      targetAudience: input.targetAudience?.trim() || null,
      searchIntent: input.searchIntent?.trim() || null,
      contentOpportunity: input.contentOpportunity?.trim() || null,
      relevanceScore: input.relevanceScore ?? 0,
      scoreBreakdown: input.scoreBreakdown ?? null,
      supportingUrls: input.supportingUrls ?? [],
      researchSources: input.researchSources ?? null,
      outline: input.outline ?? [],
      priority: input.priority ?? 0,
      status: "pending",
    })
    .returning();

  return toTopicDto(created!);
}

export async function updateBlogTopic(
  id: string,
  input: {
    topic?: string;
    targetKeyword?: string | null;
    category?: string | null;
    angle?: string | null;
    priority?: number;
    status?: BlogTopicStatus;
  },
) {
  const db = getDb();
  const [existing] = await db.select().from(blogTopics).where(eq(blogTopics.id, id)).limit(1);
  if (!existing) throw notFound("Topic not found");

  const [updated] = await db
    .update(blogTopics)
    .set({
      topic: input.topic !== undefined ? input.topic.trim() : existing.topic,
      targetKeyword:
        input.targetKeyword !== undefined ? input.targetKeyword?.trim() || null : existing.targetKeyword,
      category: input.category !== undefined ? input.category?.trim() || null : existing.category,
      angle: input.angle !== undefined ? input.angle?.trim() || null : existing.angle,
      priority: input.priority !== undefined ? input.priority : existing.priority,
      status: input.status ?? existing.status,
    })
    .where(eq(blogTopics.id, id))
    .returning();

  return toTopicDto(updated!);
}

export async function deleteBlogTopic(id: string) {
  const db = getDb();
  const [existing] = await db.select({ id: blogTopics.id }).from(blogTopics).where(eq(blogTopics.id, id)).limit(1);
  if (!existing) throw notFound("Topic not found");
  await db.delete(blogTopics).where(eq(blogTopics.id, id));
  return { deleted: true };
}

export async function getBlogSettings() {
  const db = getDb();
  const [row] = await db.select().from(blogSettings).where(eq(blogSettings.id, "default")).limit(1);
  if (row) return { autoPublish: row.autoPublish, dailyLimit: row.dailyLimit };
  const [created] = await db
    .insert(blogSettings)
    .values({ id: "default", autoPublish: false, dailyLimit: 2 })
    .onConflictDoNothing()
    .returning();
  return {
    autoPublish: created?.autoPublish ?? false,
    dailyLimit: created?.dailyLimit ?? 2,
  };
}

export async function updateBlogSettings(input: { autoPublish?: boolean; dailyLimit?: number }) {
  const db = getDb();
  const cur = await getBlogSettings();
  const autoPublish = input.autoPublish ?? cur.autoPublish;
  const dailyLimit = Math.min(10, Math.max(1, input.dailyLimit ?? cur.dailyLimit));
  await db
    .insert(blogSettings)
    .values({ id: "default", autoPublish, dailyLimit, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: blogSettings.id,
      set: { autoPublish, dailyLimit, updatedAt: new Date() },
    });
  return { autoPublish, dailyLimit };
}

export async function getBlogDiscoveryProfile() {
  const db = getDb();
  const [row] = await db
    .select()
    .from(blogDiscoveryProfile)
    .where(eq(blogDiscoveryProfile.id, "default"))
    .limit(1);
  if (row) {
    return {
      websiteName: row.websiteName,
      websiteDescription: row.websiteDescription,
      industry: row.industry,
      productsServices: row.productsServices,
      targetAudience: row.targetAudience,
      primaryKeywords: row.primaryKeywords ?? [],
      secondaryKeywords: row.secondaryKeywords ?? [],
      includedKeywords: row.includedKeywords ?? [],
      excludedKeywords: row.excludedKeywords ?? [],
      categories: row.categories ?? [],
      geography: row.geography,
    };
  }
  const [created] = await db
    .insert(blogDiscoveryProfile)
    .values({ id: "default" })
    .onConflictDoNothing()
    .returning();
  return {
    websiteName: created?.websiteName ?? "Insyder",
    websiteDescription: created?.websiteDescription ?? "",
    industry: created?.industry ?? "",
    productsServices: created?.productsServices ?? "",
    targetAudience: created?.targetAudience ?? "",
    primaryKeywords: created?.primaryKeywords ?? [],
    secondaryKeywords: created?.secondaryKeywords ?? [],
    includedKeywords: created?.includedKeywords ?? [],
    excludedKeywords: created?.excludedKeywords ?? [],
    categories: created?.categories ?? [],
    geography: created?.geography ?? "Global",
  };
}

export async function updateBlogDiscoveryProfile(input: {
  websiteName?: string;
  websiteDescription?: string;
  industry?: string;
  productsServices?: string;
  targetAudience?: string;
  primaryKeywords?: string[];
  secondaryKeywords?: string[];
  includedKeywords?: string[];
  excludedKeywords?: string[];
  categories?: string[];
  geography?: string;
}) {
  const db = getDb();
  const cur = await getBlogDiscoveryProfile();
  const next = {
    websiteName: input.websiteName?.trim() || cur.websiteName,
    websiteDescription: input.websiteDescription?.trim() || cur.websiteDescription,
    industry: input.industry?.trim() || cur.industry,
    productsServices: input.productsServices?.trim() || cur.productsServices,
    targetAudience: input.targetAudience?.trim() || cur.targetAudience,
    primaryKeywords: input.primaryKeywords ?? cur.primaryKeywords,
    secondaryKeywords: input.secondaryKeywords ?? cur.secondaryKeywords,
    includedKeywords: input.includedKeywords ?? cur.includedKeywords,
    excludedKeywords: input.excludedKeywords ?? cur.excludedKeywords,
    categories: input.categories ?? cur.categories,
    geography: input.geography?.trim() || cur.geography,
    updatedAt: new Date(),
  };
  await db
    .insert(blogDiscoveryProfile)
    .values({ id: "default", ...next })
    .onConflictDoUpdate({
      target: blogDiscoveryProfile.id,
      set: next,
    });
  return getBlogDiscoveryProfile();
}
