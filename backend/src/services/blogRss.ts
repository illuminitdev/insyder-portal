import { asc, eq, sql } from "drizzle-orm";
import { Exa } from "exa-js";
import { getEnv, isExaConfigured } from "../config/env.js";
import { getDb } from "../db/client.js";
import { blogPosts, blogRssFeeds } from "../db/schema/index.js";
import { conflict, notFound, validationError } from "../utils/errors.js";
import { computeReadingTimeMin, getBlogSettings, revalidateMarketingBlog, slugifyBlogTitle } from "./blog.js";

export type ParsedRssItem = {
  title: string;
  link: string;
  summary: string;
  imageUrl: string | null;
  categories: string[];
  publishedAt: Date | null;
};

function extractImageFromBlock(block: string, rawBody: string): string | null {
  const patterns = [
    /<media:content[^>]+url=["']([^"']+)["'][^>]*>/i,
    /<media:thumbnail[^>]+url=["']([^"']+)["'][^>]*>/i,
    /<enclosure[^>]+type=["']image\/[^"']+["'][^>]+url=["']([^"']+)["'][^>]*>/i,
    /<enclosure[^>]+url=["']([^"']+)["'][^>]+type=["']image\/[^"']+["'][^>]*>/i,
  ];
  for (const re of patterns) {
    const m = re.exec(block);
    if (m?.[1] && /^https?:\/\//i.test(m[1].trim())) return m[1].trim();
  }
  const imgMatch = /<img[^>]+src=["']([^"']+)["'][^>]*>/i.exec(rawBody);
  if (imgMatch?.[1] && /^https?:\/\//i.test(imgMatch[1].trim())) return imgMatch[1].trim();
  return null;
}

/** Best-effort fetch of og:image / twitter:image and opening paragraphs from the original article HTML. */
export async function fetchArticleExtras(articleUrl: string): Promise<{ imageUrl: string | null; summaryText: string | null }> {
  try {
    const res = await fetch(articleUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return { imageUrl: null, summaryText: null };
    const html = (await res.text()).slice(0, 250_000);

    let imageUrl: string | null = null;
    const imgPatterns = [
      /<meta[^>]+(?:property|name)=["']og:image["'][^>]+content=["']([^"']+)["'][^>]*>/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:image["'][^>]*>/i,
      /<meta[^>]+(?:property|name)=["']twitter:image["'][^>]+content=["']([^"']+)["'][^>]*>/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']twitter:image["'][^>]*>/i,
    ];
    for (const re of imgPatterns) {
      const m = re.exec(html);
      if (m?.[1]) {
        const candidate = decodeXmlEntities(m[1].trim());
        if (/^https?:\/\//i.test(candidate)) {
          imageUrl = candidate;
          break;
        }
      }
    }

    // Extract real opening paragraphs from <article> or <main> (or fallback to body)
    const articleScope =
      /<article[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1] ??
      /<main[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ??
      html;
    const cleanedScope = articleScope
      .replace(/<(script|style|nav|header|footer|aside|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ");

    const paragraphs: string[] = [];
    const pRe = /<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/gi;
    let pm: RegExpExecArray | null;
    let totalLen = 0;
    while ((pm = pRe.exec(cleanedScope)) !== null) {
      const text = stripHtml(pm[1] ?? "");
      if (
        text.length < 55 ||
        /cookie|subscribe|sign up|newsletter|privacy policy|terms of service|all rights reserved/i.test(text)
      ) {
        continue;
      }
      paragraphs.push(text);
      totalLen += text.length;
      if (paragraphs.length >= 7 || totalLen >= 2400) break;
    }

    return {
      imageUrl,
      summaryText: paragraphs.length > 0 ? paragraphs.join("\n\n") : null,
    };
  } catch {
    return { imageUrl: null, summaryText: null };
  }
}

async function fetchSummaryWithExa(articleUrl: string): Promise<{ imageUrl: string | null; summaryText: string | null }> {
  if (!isExaConfigured()) return { imageUrl: null, summaryText: null };
  try {
    const exa = new Exa(getEnv().EXA_API_KEY.trim());
    const res = await exa.getContents([articleUrl], {
      text: { maxCharacters: 1400 },
    });
    const first = res.results?.[0] as { text?: string; image?: string } | undefined;
    const rawText = first?.text?.trim() ?? "";
    const paragraphs = rawText
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 40)
      .slice(0, 4);
    return {
      imageUrl: first?.image && /^https?:\/\//i.test(first.image) ? first.image : null,
      summaryText: paragraphs.length > 0 ? paragraphs.join("\n\n") : null,
    };
  } catch {
    return { imageUrl: null, summaryText: null };
  }
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripHtml(html: string): string {
  return decodeXmlEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = re.exec(block);
  return m?.[1] ? decodeXmlEntities(m[1]).trim() : "";
}

function extractAllTags(block: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "gi");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    if (m[1]) {
      const cleaned = stripHtml(m[1]);
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

/** Parses RSS 2.0 (<item>) and Atom (<entry>) XML into normalized items. */
export function parseRssOrAtom(xml: string): ParsedRssItem[] {
  const items: ParsedRssItem[] = [];

  // RSS 2.0 <item>
  const rssItemRe = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = rssItemRe.exec(xml)) !== null) {
    const block = m[1]!;
    const title = stripHtml(extractTag(block, "title"));
    const link = stripHtml(extractTag(block, "link")) || stripHtml(extractTag(block, "guid"));
    const rawBody =
      extractTag(block, "content:encoded") ||
      extractTag(block, "description") ||
      extractTag(block, "summary");
    const summary = stripHtml(rawBody);
    const pubStr = extractTag(block, "pubDate") || extractTag(block, "dc:date");
    const parsedDate = pubStr ? new Date(pubStr) : null;
    const categories = extractAllTags(block, "category").slice(0, 5);

    if (title && /^https?:\/\//i.test(link)) {
      items.push({
        title,
        link,
        summary: summary || title,
        imageUrl: extractImageFromBlock(block, rawBody),
        categories,
        publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
      });
    }
  }

  if (items.length > 0) return items;

  // Atom <entry>
  const atomEntryRe = /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi;
  while ((m = atomEntryRe.exec(xml)) !== null) {
    const block = m[1]!;
    const title = stripHtml(extractTag(block, "title"));
    const linkMatch = /<link[^>]+href=["']([^"']+)["'][^>]*>/i.exec(block);
    const link = linkMatch?.[1]?.trim() ?? "";
    const rawBody = extractTag(block, "summary") || extractTag(block, "content");
    const summary = stripHtml(rawBody);
    const pubStr = extractTag(block, "published") || extractTag(block, "updated");
    const parsedDate = pubStr ? new Date(pubStr) : null;

    const catRe = /<category[^>]+term=["']([^"']+)["'][^>]*\/?>/gi;
    const categories: string[] = [];
    let cm: RegExpExecArray | null;
    while ((cm = catRe.exec(block)) !== null) {
      if (cm[1]) categories.push(cm[1].trim());
    }

    if (title && /^https?:\/\//i.test(link)) {
      items.push({
        title,
        link,
        summary: summary || title,
        imageUrl: extractImageFromBlock(block, rawBody),
        categories: categories.slice(0, 5),
        publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
      });
    }
  }

  return items;
}

function assertPublicFeedUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw validationError("Enter a valid RSS feed URL (starting with https:// or http://)");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw validationError("Feed URL must start with http:// or https://");
  }
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local")) {
    throw validationError("Feed URL must be a public web address");
  }
  return u.toString();
}

// ── Admin Feed CRUD ──────────────────────────────────────────────────────────

export async function listBlogRssFeeds() {
  const db = getDb();
  const rows = await db.select().from(blogRssFeeds).orderBy(asc(blogRssFeeds.createdAt));
  return {
    feeds: rows.map((r) => ({
      id: r.id,
      name: r.name,
      url: r.url,
      category: r.category,
      enabled: r.enabled,
      lastFetchedAt: r.lastFetchedAt ? r.lastFetchedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function createBlogRssFeed(input: { name: string; url: string; category?: string | null }) {
  const db = getDb();
  const url = assertPublicFeedUrl(input.url);
  const [dup] = await db.select({ id: blogRssFeeds.id }).from(blogRssFeeds).where(eq(blogRssFeeds.url, url)).limit(1);
  if (dup) throw conflict("This RSS feed URL is already added.");

  const [created] = await db
    .insert(blogRssFeeds)
    .values({
      name: input.name.trim(),
      url,
      category: input.category?.trim() || null,
      enabled: true,
    })
    .returning();

  return {
    id: created!.id,
    name: created!.name,
    url: created!.url,
    category: created!.category,
    enabled: created!.enabled,
    lastFetchedAt: null,
    createdAt: created!.createdAt.toISOString(),
  };
}

export async function updateBlogRssFeed(
  id: string,
  input: { name?: string; url?: string; category?: string | null; enabled?: boolean },
) {
  const db = getDb();
  const [existing] = await db.select().from(blogRssFeeds).where(eq(blogRssFeeds.id, id)).limit(1);
  if (!existing) throw notFound("RSS feed not found");

  const nextUrl = input.url !== undefined ? assertPublicFeedUrl(input.url) : existing.url;
  const [updated] = await db
    .update(blogRssFeeds)
    .set({
      name: input.name !== undefined ? input.name.trim() : existing.name,
      url: nextUrl,
      category: input.category !== undefined ? input.category?.trim() || null : existing.category,
      enabled: input.enabled !== undefined ? input.enabled : existing.enabled,
    })
    .where(eq(blogRssFeeds.id, id))
    .returning();

  return {
    id: updated!.id,
    name: updated!.name,
    url: updated!.url,
    category: updated!.category,
    enabled: updated!.enabled,
    lastFetchedAt: updated!.lastFetchedAt ? updated!.lastFetchedAt.toISOString() : null,
    createdAt: updated!.createdAt.toISOString(),
  };
}

export async function deleteBlogRssFeed(id: string) {
  const db = getDb();
  const [existing] = await db.select({ id: blogRssFeeds.id }).from(blogRssFeeds).where(eq(blogRssFeeds.id, id)).limit(1);
  if (!existing) throw notFound("RSS feed not found");
  await db.delete(blogRssFeeds).where(eq(blogRssFeeds.id, id));
  return { deleted: true };
}

// ── Curated RSS Ingestion (Option A) ─────────────────────────────────────────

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

export type RssImportResult = {
  imported: number;
  duplicatesSkipped: number;
  feedsChecked: string[];
};

/**
 * Fetches enabled RSS/Atom feeds and creates up to `maxPosts` curated summary posts
 * with attribution links back to the original article.
 */
export async function importCuratedPostsFromRss(maxPosts = 1, feedId?: string): Promise<RssImportResult> {
  const db = getDb();
  const feeds = await db
    .select()
    .from(blogRssFeeds)
    .where(feedId ? eq(blogRssFeeds.id, feedId) : eq(blogRssFeeds.enabled, true))
    .orderBy(sql`${blogRssFeeds.lastFetchedAt} ASC NULLS FIRST`, asc(blogRssFeeds.createdAt));

  if (feeds.length === 0) return { imported: 0, duplicatesSkipped: 0, feedsChecked: [] };

  const settings = await getBlogSettings();
  const status = settings.autoPublish ? "published" : "draft";
  const now = new Date();
  let createdCount = 0;
  let duplicatesSkipped = 0;
  const feedsChecked: string[] = [];

  const perFeedCap = Math.max(1, Math.ceil(maxPosts / feeds.length));

  for (const feed of feeds) {
    if (createdCount >= maxPosts) break;
    feedsChecked.push(feed.name);
    let createdFromThisFeed = 0;
    try {
      const res = await fetch(feed.url, {
        headers: { "User-Agent": "InsyderBlogBot/1.0 (+https://insyder.ai)" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        console.warn(`[blog-rss] Feed ${feed.name} returned HTTP ${res.status}`);
        continue;
      }
      const xml = await res.text();
      await db.update(blogRssFeeds).set({ lastFetchedAt: now }).where(eq(blogRssFeeds.id, feed.id));

      const items = parseRssOrAtom(xml);
      for (const item of items) {
        if (createdCount >= maxPosts || createdFromThisFeed >= perFeedCap) break;

        // Skip if already imported by sourceUrl
        const [dup] = await db
          .select({ id: blogPosts.id })
          .from(blogPosts)
          .where(eq(blogPosts.sourceUrl, item.link))
          .limit(1);
        if (dup) {
          duplicatesSkipped++;
          continue;
        }

        const needsSummary = item.summary.length < 600;
        let extras = !item.imageUrl || needsSummary ? await fetchArticleExtras(item.link) : { imageUrl: null, summaryText: null };
        if (needsSummary && !extras.summaryText) {
          const exaExtras = await fetchSummaryWithExa(item.link);
          extras = {
            imageUrl: extras.imageUrl || exaExtras.imageUrl,
            summaryText: exaExtras.summaryText,
          };
        }

        const fullSummary =
          extras.summaryText && extras.summaryText.length > item.summary.length
            ? extras.summaryText
            : item.summary;
        const cleanSummary =
          fullSummary.length > 2600 ? `${fullSummary.slice(0, 2597).trimEnd()}...` : fullSummary;

        const leadSource = item.summary.length >= 25 ? item.summary : cleanSummary;
        const excerpt =
          leadSource.length > 220 ? `${leadSource.slice(0, 217).trimEnd()}...` : leadSource;

        const isShortSummary = cleanSummary === excerpt;
        const contentMd = [
          ...(isShortSummary ? [] : [cleanSummary, ""]),
          `**Source:** [Read the full article on ${feed.name}](${item.link})`,
        ].join("\n");

        const slug = await ensureUniqueSlug(slugifyBlogTitle(item.title));
        const tags = [
          ...item.categories.map((c) => slugifyBlogTitle(c)),
          ...(feed.category ? [slugifyBlogTitle(feed.category)] : []),
        ]
          .filter(Boolean)
          .slice(0, 5);

        const coverImageUrl = item.imageUrl || extras.imageUrl;

        const [inserted] = await db
          .insert(blogPosts)
          .values({
            slug,
            title: item.title,
            excerpt,
            contentMd,
            coverImageUrl,
            authorName: feed.name,
            authorRole: "Curated Industry Signal",
            category: feed.category || "Industry News",
            tags: tags.length > 0 ? [...new Set(tags)] : ["industry-news"],
            readingTimeMin: computeReadingTimeMin(contentMd),
            seoTitle: item.title,
            seoDescription: excerpt.slice(0, 155),
            status,
            source: "automated",
            sourceUrl: item.link,
            publishedAt: status === "published" ? now : null,
            updatedAt: now,
          })
          .returning();

        if (status === "published" && inserted) {
          void revalidateMarketingBlog(inserted.slug);
        }
        createdCount++;
        createdFromThisFeed++;
      }
    } catch (err) {
      console.warn(`[blog-rss] Failed to fetch ${feed.name}:`, err instanceof Error ? err.message : err);
    }
  }

  return { imported: createdCount, duplicatesSkipped, feedsChecked };
}
