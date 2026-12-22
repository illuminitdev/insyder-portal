import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { blogPosts, blogTopics } from "../db/schema/index.js";
import { notFound, validationError } from "../utils/errors.js";
import {
  computeReadingTimeMin,
  createBlogTopic,
  getBlogDiscoveryProfile,
  slugifyBlogTitle,
  toAdminPost,
} from "./blog.js";
import {
  getInsyderBrandContext,
  researchTopicWithExa,
  searchExaResearchSources,
  type ExaResearchSource,
} from "./blogExa.js";
import {
  evaluateTopicsWithGemini,
  generateBlogArticleWithGemini,
  regenerateBlogSectionWithGemini,
  reviewBlogQualityWithGemini,
} from "./blogGemini.js";

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "how", "in",
  "into", "is", "it", "of", "on", "or", "that", "the", "to", "what", "when", "why", "with",
]);

function tokenizeTitle(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w)),
  );
}

/** Deterministic semantic/token overlap check against existing posts & topics. */
function isTooSimilarToExisting(candidate: string, existingCorpus: string[]): boolean {
  const candLower = candidate.toLowerCase().trim();
  const candTokens = tokenizeTitle(candidate);
  for (const existing of existingCorpus) {
    const exLower = existing.toLowerCase().trim();
    if (!exLower) continue;
    if (exLower === candLower) return true;
    const exTokens = tokenizeTitle(existing);
    if (candTokens.size === 0 || exTokens.size === 0) continue;
    let intersection = 0;
    for (const t of candTokens) {
      if (exTokens.has(t)) intersection++;
    }
    const union = candTokens.size + exTokens.size - intersection;
    const jaccard = union > 0 ? intersection / union : 0;
    const overlapMin = intersection / Math.min(candTokens.size, exTokens.size);
    if (jaccard >= 0.55 || overlapMin >= 0.75) return true;
  }
  return false;
}

/**
 * Discovers relevant web research via Exa Search API, evaluates and synthesizes
 * original blog topic proposals with Google Gemini, and saves them to `blog_topics`.
 */
export async function discoverBlogTopics(opts: {
  focus?: string;
  count?: number;
  includeKeywords?: string[];
  excludeKeywords?: string[];
} = {}) {
  const db = getDb();
  const count = Math.min(8, Math.max(1, opts.count ?? 5));
  const profile = await getBlogDiscoveryProfile();

  const [existingTopics, existingPosts] = await Promise.all([
    db
      .select({ topic: blogTopics.topic, category: blogTopics.category })
      .from(blogTopics)
      .orderBy(desc(blogTopics.createdAt))
      .limit(100),
    db
      .select({ title: blogPosts.title, category: blogPosts.category })
      .from(blogPosts)
      .orderBy(desc(blogPosts.createdAt))
      .limit(100),
  ]);

  const existingTitles = [
    ...existingTopics.map((t) => t.topic),
    ...existingPosts.map((p) => p.title),
  ];

  const recentCategoryCounts: Record<string, number> = {};
  for (const c of profile.categories) recentCategoryCounts[c] = 0;
  for (const row of [...existingTopics.slice(0, 20), ...existingPosts.slice(0, 20)]) {
    if (row.category) {
      recentCategoryCounts[row.category] = (recentCategoryCounts[row.category] ?? 0) + 1;
    }
  }

  const sources = await searchExaResearchSources(profile, {
    focus: opts.focus,
    includeKeywords: opts.includeKeywords,
    excludeKeywords: opts.excludeKeywords,
    maxSources: 12,
  });

  if (sources.length === 0) {
    return { discovered: 0, topics: [] };
  }

  const evaluated = await evaluateTopicsWithGemini({
    profile,
    sources,
    existingTitles,
    recentCategoryCounts,
    includeKeywords: opts.includeKeywords,
    excludeKeywords: opts.excludeKeywords,
    count,
  });

  const sourceByUrl = new Map(sources.map((s) => [s.url, s]));
  const excludedLower = [...(profile.excludedKeywords ?? []), ...(opts.excludeKeywords ?? [])]
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

  const created = [];
  for (const prop of evaluated) {
    const haystack = `${prop.title} ${prop.description} ${prop.primaryKeyword}`.toLowerCase();
    if (excludedLower.some((ex) => haystack.includes(ex))) continue;
    if (isTooSimilarToExisting(prop.title, existingTitles)) continue;
    existingTitles.push(prop.title);

    const topicResearchSources = prop.supportingUrls
      .map((u) => sourceByUrl.get(u))
      .filter((s): s is ExaResearchSource => Boolean(s))
      .map((s) => ({
        title: s.title,
        url: s.url,
        publisher: s.publisher,
        publishedDate: s.publishedDate,
        snippet: s.snippet,
      }));

    const saved = await createBlogTopic({
      topic: prop.title,
      description: prop.description,
      targetKeyword: prop.primaryKeyword,
      secondaryKeywords: prop.secondaryKeywords,
      category: prop.category,
      angle: prop.relevanceReason,
      relevanceReason: prop.relevanceReason,
      targetAudience: prop.targetAudience,
      searchIntent: prop.searchIntent,
      contentOpportunity: prop.contentOpportunity,
      relevanceScore: prop.relevanceScore,
      scoreBreakdown: prop.scoreBreakdown,
      supportingUrls: prop.supportingUrls,
      researchSources: topicResearchSources,
      outline: prop.outline,
      priority: prop.relevanceScore,
    });
    created.push(saved);
  }

  return { discovered: created.length, topics: created };
}

async function ensureUniqueSlug(baseSlug: string): Promise<string> {
  const db = getDb();
  let candidate = baseSlug;
  for (let i = 0; i < 10; i++) {
    const [existing] = await db
      .select({ id: blogPosts.id })
      .from(blogPosts)
      .where(eq(blogPosts.slug, candidate))
      .limit(1);
    if (!existing) return candidate;
    candidate = `${baseSlug}-${i + 2}`;
  }
  return `${baseSlug}-${Date.now()}`;
}

/**
 * Full editorial pipeline for an approved topic:
 * 1. Deep-research the topic via Exa Search API + load live Insyder brand context.
 * 2. Generate an original long-form article + full SEO metadata via Gemini.
 * 3. Run a separate AI editorial quality review via Gemini.
 * 4. Save as `draft` (never auto-published) so the administrator can review, edit, and publish.
 */
export async function generateBlogFromTopic(topicId: string) {
  const db = getDb();
  const [topicRow] = await db.select().from(blogTopics).where(eq(blogTopics.id, topicId)).limit(1);
  if (!topicRow) throw notFound("Topic not found");

  const previousStatus = topicRow.status === "generating" ? "approved" : topicRow.status;
  await db.update(blogTopics).set({ status: "generating" }).where(eq(blogTopics.id, topicId));

  try {
    const [profile, brandContext, researchSources] = await Promise.all([
      getBlogDiscoveryProfile(),
      getInsyderBrandContext(),
      researchTopicWithExa({
        topicTitle: topicRow.topic,
        primaryKeyword: topicRow.targetKeyword,
        secondaryKeywords: topicRow.secondaryKeywords ?? [],
        existingUrls: topicRow.supportingUrls ?? [],
      }),
    ]);

    const generated = await generateBlogArticleWithGemini({
      profile,
      brandContext,
      researchSources,
      topic: {
        title: topicRow.topic,
        description: topicRow.description,
        category: topicRow.category,
        relevanceReason: topicRow.relevanceReason ?? topicRow.angle,
        targetAudience: topicRow.targetAudience,
        searchIntent: topicRow.searchIntent,
        primaryKeyword: topicRow.targetKeyword,
        secondaryKeywords: topicRow.secondaryKeywords ?? [],
        outline: topicRow.outline ?? [],
        supportingUrls: topicRow.supportingUrls ?? [],
      },
    });

    const qualityReview = await reviewBlogQualityWithGemini({
      profile,
      brandContext,
      article: {
        title: generated.title,
        excerpt: generated.excerpt,
        contentMd: generated.contentMd,
        seoTitle: generated.seoTitle,
        seoDescription: generated.seoDescription,
        primaryKeyword: generated.primaryKeyword,
        secondaryKeywords: generated.secondaryKeywords,
      },
      researchSources,
    });

    const slug = await ensureUniqueSlug(slugifyBlogTitle(generated.slug || generated.title));
    const tags = [
      ...(generated.primaryKeyword ? [slugifyBlogTitle(generated.primaryKeyword)] : []),
      ...generated.secondaryKeywords.map((k) => slugifyBlogTitle(k)),
      ...(topicRow.category ? [slugifyBlogTitle(topicRow.category)] : []),
    ].filter(Boolean);

    const coverImageUrl = researchSources.find((s) => s.imageUrl)?.imageUrl ?? null;
    const now = new Date();

    const [inserted] = await db
      .insert(blogPosts)
      .values({
        slug,
        title: generated.title,
        excerpt: generated.excerpt,
        contentMd: generated.contentMd,
        coverImageUrl,
        authorName: `${profile.websiteName} Team`,
        authorRole: "Editorial & Research",
        category: topicRow.category || profile.categories[0] || "Insights",
        tags: [...new Set(tags)].slice(0, 6),
        readingTimeMin: computeReadingTimeMin(generated.contentMd),
        seoTitle: generated.seoTitle,
        seoDescription: generated.seoDescription,
        seoMeta: {
          primaryKeyword: generated.primaryKeyword,
          secondaryKeywords: generated.secondaryKeywords,
          searchIntent: generated.searchIntent,
          suggestedInternalLinks: generated.suggestedInternalLinks,
          featuredImageDescription: generated.featuredImageDescription,
          featuredImageAlt: generated.featuredImageAlt,
          unverifiedClaims: generated.unverifiedClaims,
        },
        researchSources: researchSources.map((s) => ({
          url: s.url,
          title: s.title,
          publisher: s.publisher,
          publishedDate: s.publishedDate,
          snippet: s.snippet,
        })),
        qualityReview,
        // Never automatically publish AI-generated content
        status: "draft",
        source: "automated",
        publishedAt: null,
        updatedAt: now,
      })
      .returning();

    await db
      .update(blogTopics)
      .set({ status: "generated", usedPostId: inserted!.id })
      .where(eq(blogTopics.id, topicRow.id));

    return toAdminPost(inserted!);
  } catch (err) {
    await db.update(blogTopics).set({ status: previousStatus }).where(eq(blogTopics.id, topicId));
    throw err;
  }
}

/** Re-runs the independent AI editorial quality review on an existing post after admin edits. */
export async function rerunPostQualityReview(postId: string) {
  const db = getDb();
  const [post] = await db.select().from(blogPosts).where(eq(blogPosts.id, postId)).limit(1);
  if (!post) throw notFound("Blog post not found");

  const [profile, brandContext] = await Promise.all([getBlogDiscoveryProfile(), getInsyderBrandContext()]);
  const sources = (Array.isArray(post.researchSources) ? post.researchSources : []) as ExaResearchSource[];
  const seoMeta = (post.seoMeta ?? {}) as { primaryKeyword?: string; secondaryKeywords?: string[] };

  const qualityReview = await reviewBlogQualityWithGemini({
    profile,
    brandContext,
    article: {
      title: post.title,
      excerpt: post.excerpt,
      contentMd: post.contentMd,
      seoTitle: post.seoTitle,
      seoDescription: post.seoDescription,
      primaryKeyword: seoMeta.primaryKeyword,
      secondaryKeywords: seoMeta.secondaryKeywords,
    },
    researchSources: sources,
  });

  const [updated] = await db
    .update(blogPosts)
    .set({ qualityReview, updatedAt: new Date() })
    .where(eq(blogPosts.id, postId))
    .returning();

  return toAdminPost(updated!);
}

/** Regenerates an existing draft/post (e.g. refining sections) using its stored research sources + instructions. */
export async function regenerateBlogPost(postId: string, instruction?: string) {
  const db = getDb();
  const [post] = await db.select().from(blogPosts).where(eq(blogPosts.id, postId)).limit(1);
  if (!post) throw notFound("Blog post not found");

  const [profile, brandContext] = await Promise.all([getBlogDiscoveryProfile(), getInsyderBrandContext()]);
  let sources = (Array.isArray(post.researchSources) ? post.researchSources : []) as ExaResearchSource[];
  const seoMeta = (post.seoMeta ?? {}) as {
    primaryKeyword?: string;
    secondaryKeywords?: string[];
    searchIntent?: string;
  };

  if (sources.length === 0) {
    sources = await researchTopicWithExa({
      topicTitle: post.title,
      primaryKeyword: seoMeta.primaryKeyword,
      secondaryKeywords: seoMeta.secondaryKeywords,
    });
  }

  const generated = await generateBlogArticleWithGemini({
    profile,
    brandContext,
    researchSources: sources,
    instruction,
    topic: {
      title: post.title,
      description: post.excerpt,
      category: post.category,
      relevanceReason: null,
      targetAudience: profile.targetAudience,
      searchIntent: seoMeta.searchIntent ?? "Informational",
      primaryKeyword: seoMeta.primaryKeyword ?? null,
      secondaryKeywords: seoMeta.secondaryKeywords ?? [],
      outline: [],
      supportingUrls: sources.map((s) => s.url),
    },
  });

  const qualityReview = await reviewBlogQualityWithGemini({
    profile,
    brandContext,
    article: {
      title: generated.title,
      excerpt: generated.excerpt,
      contentMd: generated.contentMd,
      seoTitle: generated.seoTitle,
      seoDescription: generated.seoDescription,
      primaryKeyword: generated.primaryKeyword,
      secondaryKeywords: generated.secondaryKeywords,
    },
    researchSources: sources,
  });

  const [updated] = await db
    .update(blogPosts)
    .set({
      title: generated.title,
      excerpt: generated.excerpt,
      contentMd: generated.contentMd,
      readingTimeMin: computeReadingTimeMin(generated.contentMd),
      seoTitle: generated.seoTitle,
      seoDescription: generated.seoDescription,
      seoMeta: {
        primaryKeyword: generated.primaryKeyword,
        secondaryKeywords: generated.secondaryKeywords,
        searchIntent: generated.searchIntent,
        suggestedInternalLinks: generated.suggestedInternalLinks,
        featuredImageDescription: generated.featuredImageDescription,
        featuredImageAlt: generated.featuredImageAlt,
        unverifiedClaims: generated.unverifiedClaims,
      },
      researchSources: sources.map((s) => ({
        url: s.url,
        title: s.title,
        publishedDate: s.publishedDate,
        snippet: s.snippet,
      })),
      qualityReview,
      updatedAt: new Date(),
    })
    .where(eq(blogPosts.id, postId))
    .returning();

  return toAdminPost(updated!);
}

/** Regenerates a single H2 section in an existing post using stored research sources. */
export async function regenerateBlogSection(postId: string, sectionHeading: string, instruction?: string) {
  const db = getDb();
  const [post] = await db.select().from(blogPosts).where(eq(blogPosts.id, postId)).limit(1);
  if (!post) throw notFound("Blog post not found");

  const lines = post.contentMd.split(/\r?\n/);
  const targetNorm = sectionHeading.trim().toLowerCase();
  const startIdx = lines.findIndex((l) => {
    const m = /^##\s+(.+)$/.exec(l.trim());
    return m && m[1]!.trim().toLowerCase() === targetNorm;
  });
  if (startIdx === -1) {
    throw validationError(`Section "## ${sectionHeading}" not found in article.`);
  }

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i]!.trim())) {
      endIdx = i;
      break;
    }
  }

  const currentSectionMd = lines.slice(startIdx, endIdx).join("\n");
  const [profile, brandContext] = await Promise.all([getBlogDiscoveryProfile(), getInsyderBrandContext()]);
  const sources = (Array.isArray(post.researchSources) ? post.researchSources : []) as ExaResearchSource[];

  const { sectionMd } = await regenerateBlogSectionWithGemini({
    profile,
    brandContext,
    researchSources: sources,
    articleTitle: post.title,
    sectionHeading,
    currentSectionMd,
    instruction,
  });

  const nextLines = [...lines.slice(0, startIdx), sectionMd.trim(), "", ...lines.slice(endIdx)];
  const nextContentMd = nextLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  const [updated] = await db
    .update(blogPosts)
    .set({
      contentMd: nextContentMd,
      readingTimeMin: computeReadingTimeMin(nextContentMd),
      updatedAt: new Date(),
    })
    .where(eq(blogPosts.id, postId))
    .returning();

  return toAdminPost(updated!);
}

/** Picks the top approved (or pending) topic (or discovers new ones if queue is empty) and generates up to `maxPosts` drafts. */
export async function generateFromPendingTopics(maxPosts = 1): Promise<{
  generated: number;
  topicsUsed: string[];
}> {
  const db = getDb();
  let queue = await db
    .select()
    .from(blogTopics)
    .where(inArray(blogTopics.status, ["approved", "pending"]))
    .orderBy(
      sql`CASE WHEN ${blogTopics.status} = 'approved' THEN 0 ELSE 1 END`,
      desc(blogTopics.relevanceScore),
      desc(blogTopics.priority),
      asc(blogTopics.createdAt),
    )
    .limit(maxPosts);

  if (queue.length < maxPosts) {
    await discoverBlogTopics({ count: Math.max(3, maxPosts) });
    queue = await db
      .select()
      .from(blogTopics)
      .where(inArray(blogTopics.status, ["approved", "pending"]))
      .orderBy(
        sql`CASE WHEN ${blogTopics.status} = 'approved' THEN 0 ELSE 1 END`,
        desc(blogTopics.relevanceScore),
        desc(blogTopics.priority),
        asc(blogTopics.createdAt),
      )
      .limit(maxPosts);
  }

  let generated = 0;
  const topicsUsed: string[] = [];
  for (const t of queue) {
    await generateBlogFromTopic(t.id);
    generated++;
    topicsUsed.push(t.topic);
  }

  return { generated, topicsUsed };
}
