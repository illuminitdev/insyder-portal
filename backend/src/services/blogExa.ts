import { Exa } from "exa-js";
import { getEnv, isExaConfigured } from "../config/env.js";
import { providerNotConfigured } from "../utils/errors.js";

export type DiscoveryProfileData = {
  websiteName: string;
  websiteDescription: string;
  industry: string;
  productsServices: string;
  targetAudience: string;
  primaryKeywords: string[];
  secondaryKeywords: string[];
  includedKeywords: string[];
  excludedKeywords: string[];
  categories: string[];
  geography: string;
};

export type ExaResearchSource = {
  url: string;
  title: string;
  publisher: string | null;
  publishedDate: string | null;
  snippet: string;
  imageUrl: string | null;
};

function extractPublisher(url: string, author?: string | null): string | null {
  if (author && author.trim()) return author.trim();
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return null;
  }
}

/** Builds targeted search queries from the configurable business & SEO profile. */
export function buildDiscoveryQueries(
  profile: DiscoveryProfileData,
  focus?: string,
  includeKeywords: string[] = [],
): string[] {
  const geo = profile.geography && !/global/i.test(profile.geography) ? ` ${profile.geography}` : "";
  const inc = [...includeKeywords, ...(profile.includedKeywords ?? [])].filter(Boolean);
  const incStr = inc.length > 0 ? ` ${inc.slice(0, 2).join(" ")}` : "";

  if (focus?.trim()) {
    const f = focus.trim();
    return [
      `${f}${incStr} ${profile.industry}${geo}`,
      `${f} ${profile.primaryKeywords.slice(0, 2).join(" ")}${geo}`,
    ];
  }

  const queries: string[] = [];
  if (inc.length > 0) {
    queries.push(`${inc.slice(0, 3).join(" ")} ${profile.industry}${geo}`);
  }
  if (profile.primaryKeywords.length > 0) {
    queries.push(`${profile.primaryKeywords.slice(0, 3).join(" ")}${incStr} ${profile.industry}${geo}`);
  }
  if (profile.secondaryKeywords.length > 0) {
    queries.push(`${profile.secondaryKeywords.slice(0, 3).join(" ")} trends challenges${geo}`);
  }
  queries.push(`${profile.industry} buyer trends market shifts${geo}`);
  return queries.slice(0, 3);
}

/**
 * Queries Exa Search API for supporting web research sources (not ready-made blogs to copy).
 * Uses EXA_API_KEY from environment variables only.
 */
export async function searchExaResearchSources(
  profile: DiscoveryProfileData,
  opts: { focus?: string; maxSources?: number; includeKeywords?: string[]; excludeKeywords?: string[] } = {},
): Promise<ExaResearchSource[]> {
  if (!isExaConfigured()) {
    throw providerNotConfigured("Exa", "EXA_API_KEY");
  }

  const exa = new Exa(getEnv().EXA_API_KEY.trim());
  const queries = buildDiscoveryQueries(profile, opts.focus, opts.includeKeywords);
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const maxSources = opts.maxSources ?? 12;
  const excludedLower = [...(profile.excludedKeywords ?? []), ...(opts.excludeKeywords ?? [])]
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

  const seenUrls = new Set<string>();
  const sources: ExaResearchSource[] = [];

  for (const query of queries) {
    if (sources.length >= maxSources) break;
    const res = await exa.searchAndContents(query, {
      numResults: 5,
      startPublishedDate: since,
      text: { maxCharacters: 900 },
    });

    for (const r of res.results ?? []) {
      if (sources.length >= maxSources) break;
      const url = (r.url ?? "").trim();
      const title = (r.title ?? "").trim();
      if (!url || !title || seenUrls.has(url)) continue;

      const snippet = ((r as { text?: string }).text ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 700);
      const haystack = `${title} ${snippet}`.toLowerCase();
      if (excludedLower.some((ex) => haystack.includes(ex))) continue;

      seenUrls.add(url);
      const img = (r as { image?: string }).image;

      sources.push({
        url,
        title,
        publisher: extractPublisher(url, (r as { author?: string }).author),
        publishedDate: (r as { publishedDate?: string }).publishedDate ?? null,
        snippet: snippet || title,
        imageUrl: img && /^https?:\/\//i.test(img) ? img : null,
      });
    }
  }

  return sources;
}

export const INSYDER_VERIFIED_PAGES = [
  { path: "/", label: "Insyder Home" },
  { path: "/product", label: "Product Tour" },
  { path: "/discover", label: "Discover Buying Signals" },
  { path: "/monitor", label: "Account Monitoring" },
  { path: "/accounts", label: "Account Intelligence & Qualification" },
  { path: "/contact-profiling", label: "Contact Profiling & Role Hypotheses" },
  { path: "/outreach", label: "Outreach & Drafts" },
  { path: "/solutions", label: "Solutions by Revenue Team" },
  { path: "/about", label: "About Insyder" },
  { path: "/demo", label: "Book a Demo" },
  { path: "/blog", label: "Insyder Blog" },
] as const;

const VERIFIED_INSYDER_FALLBACK = [
  "Insyder (https://insyderlabs.com/) is an account intelligence platform for B2B infrastructure and enterprise revenue teams.",
  "Verified capabilities:",
  "- Discover: Find accounts showing buying signals (new sites/data centers, infrastructure hiring, hardware refresh, compute expansion, procurement/tenders, cloud migration) with verifiable web evidence.",
  "- Monitor: Track target accounts and watchlists for new signals on a schedule.",
  "- Accounts & Qualification: Build evidence-backed qualification briefs, review sources, mark evidence reviewed or stale, and route through sales acceptance.",
  "- Contact Profiling: Identify decision makers and build role hypotheses before the first call.",
  "- Outreach & CRM Sync: Draft evidence-backed outreach (Insyder never sends emails or makes calls automatically) and sync accepted accounts to HubSpot or Salesforce without duplicates.",
  "- Partner Handoffs: Share only permitted fields and agreed follow-up dates with channel partners.",
].join("\n");

/** Fetches live context from https://insyderlabs.com/ (with verified fallback) so Gemini never invents Insyder features. */
export async function getInsyderBrandContext(): Promise<string> {
  try {
    const res = await fetch("https://insyderlabs.com/", {
      headers: { "User-Agent": "InsyderEditorialBot/1.0" },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const html = (await res.text()).slice(0, 80_000);
      const text = html
        .replace(/<(script|style|nav|footer|svg)[^>]*>[\s\S]*?<\/\1>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 1800);
      if (text.length > 200) {
        return `${VERIFIED_INSYDER_FALLBACK}\n\nLive homepage excerpt (https://insyderlabs.com/):\n${text}`;
      }
    }
  } catch {
    // Fall back to verified product summary
  }
  return VERIFIED_INSYDER_FALLBACK;
}

/**
 * Deeply researches an approved topic via Exa Search API before writing,
 * prioritizing primary sources, official announcements, and credible industry reports.
 */
export async function researchTopicWithExa(input: {
  topicTitle: string;
  primaryKeyword?: string | null;
  secondaryKeywords?: string[];
  existingUrls?: string[];
}): Promise<ExaResearchSource[]> {
  if (!isExaConfigured()) {
    throw providerNotConfigured("Exa", "EXA_API_KEY");
  }

  const exa = new Exa(getEnv().EXA_API_KEY.trim());
  const kw = input.primaryKeyword?.trim() || "";
  const queries = [
    input.topicTitle,
    `${input.topicTitle} ${kw} report announcement analysis`.trim(),
    `${kw} ${input.secondaryKeywords?.slice(0, 2).join(" ") ?? ""} enterprise examples best practices`.trim(),
  ];

  const seenUrls = new Set<string>();
  const sources: ExaResearchSource[] = [];

  for (const query of queries) {
    if (sources.length >= 10) break;
    const res = await exa.searchAndContents(query, {
      numResults: 4,
      text: { maxCharacters: 1500 },
    });

    for (const r of res.results ?? []) {
      if (sources.length >= 10) break;
      const url = (r.url ?? "").trim();
      const title = (r.title ?? "").trim();
      if (!url || !title || seenUrls.has(url)) continue;
      seenUrls.add(url);

      const snippet = ((r as { text?: string }).text ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 1200);
      const img = (r as { image?: string }).image;

      sources.push({
        url,
        title,
        publisher: extractPublisher(url, (r as { author?: string }).author),
        publishedDate: (r as { publishedDate?: string }).publishedDate ?? null,
        snippet: snippet || title,
        imageUrl: img && /^https?:\/\//i.test(img) ? img : null,
      });
    }
  }

  // Ensure any pre-existing supporting URLs from topic discovery are also hydrated if not already fetched
  const missingUrls = (input.existingUrls ?? []).filter((u) => !seenUrls.has(u)).slice(0, 3);
  if (missingUrls.length > 0) {
    try {
      const contents = await exa.getContents(missingUrls, { text: { maxCharacters: 1200 } });
      for (const r of contents.results ?? []) {
        const url = (r.url ?? "").trim();
        if (!url || seenUrls.has(url)) continue;
        seenUrls.add(url);
        sources.push({
          url,
          title: (r.title ?? url).trim(),
          publisher: extractPublisher(url, (r as { author?: string }).author),
          publishedDate: (r as { publishedDate?: string }).publishedDate ?? null,
          snippet: ((r as { text?: string }).text ?? "").replace(/\s+/g, " ").trim().slice(0, 1200),
          imageUrl: (r as { image?: string }).image ?? null,
        });
      }
    } catch {
      // Best-effort hydration
    }
  }

  return sources;
}
