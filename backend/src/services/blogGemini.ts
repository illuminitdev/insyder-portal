import { getEnv } from "../config/env.js";
import { providerError, providerNotConfigured } from "../utils/errors.js";
import { INSYDER_VERIFIED_PAGES, type DiscoveryProfileData, type ExaResearchSource } from "./blogExa.js";

export type TopicScoreBreakdown = {
  nicheRelevance: number;
  audienceRelevance: number;
  serviceRelevance: number;
  contentOpportunity: number;
  researchQuality: number;
};

export type EvaluatedTopicProposal = {
  title: string;
  description: string;
  category: string;
  relevanceReason: string;
  targetAudience: string;
  searchIntent: string;
  primaryKeyword: string;
  secondaryKeywords: string[];
  contentOpportunity: string;
  relevanceScore: number;
  scoreBreakdown: TopicScoreBreakdown;
  supportingUrls: string[];
  outline: string[];
};

function getGeminiConfig() {
  const env = getEnv();
  const key = env.GEMINI_API_KEY.trim();
  if (!key) {
    throw providerNotConfigured("Gemini", "GEMINI_API_KEY");
  }
  const model = (env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
  return { key, model };
}

function tryParseGeminiJson<T>(raw: string): T | null {
  const candidates = [raw.trim()];
  const unfenced = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (unfenced && unfenced !== candidates[0]) candidates.push(unfenced);

  const firstBrace = unfenced.indexOf("{");
  const lastBrace = unfenced.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(unfenced.slice(firstBrace, lastBrace + 1));
  }

  for (const c of candidates) {
    try {
      return JSON.parse(c) as T;
    } catch {
      // try next normalization
    }
  }
  return null;
}

async function callGeminiRaw(
  systemInstruction: string,
  userPrompt: string,
  mimeType: "application/json" | "text/plain",
  temperature: number,
): Promise<{ text: string; finishReason?: string }> {
  const { key, model } = getGeminiConfig();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

  let lastReason = `Gemini API returned HTTP 503.`;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, attempt * 1500));
    }

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: attempt === 0 ? temperature : 0.3,
            maxOutputTokens: 8192,
            responseMimeType: mimeType,
          },
        }),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network/timeout error";
      if (attempt < 2) {
        lastReason = `Gemini request timed out or failed (${msg}).`;
        continue;
      }
      throw providerError(`Gemini request failed after retries: ${msg}`);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if ((res.status === 503 || res.status === 429) && attempt < 2) {
        lastReason = `Gemini API temporarily busy (HTTP ${res.status}). Please try again in a moment.`;
        continue;
      }
      throw providerError(`Gemini API returned HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const candidate = data.candidates?.[0];
    const raw = candidate?.content?.parts?.map((p) => p.text ?? "").join("").trim() ?? "";
    if (!raw) {
      lastReason = "Gemini API returned an empty response.";
      continue;
    }
    return { text: raw, finishReason: candidate?.finishReason };
  }

  throw providerError(lastReason);
}

async function callGeminiJson<T>(systemInstruction: string, userPrompt: string): Promise<T> {
  let lastReason = "Gemini API returned invalid JSON.";
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text: raw, finishReason } = await callGeminiRaw(
      systemInstruction,
      userPrompt,
      "application/json",
      attempt === 0 ? 0.5 : 0.3,
    );

    const parsed = tryParseGeminiJson<T>(raw);
    if (parsed !== null) return parsed;

    console.warn(
      `[blogGemini] Invalid JSON on attempt ${attempt + 1} (finishReason=${finishReason ?? "unknown"}, len=${raw.length}):`,
      raw.slice(0, 240),
    );
    lastReason =
      finishReason === "MAX_TOKENS"
        ? "Gemini response exceeded token limit before finishing JSON. Please retry."
        : "Gemini API returned invalid JSON.";
  }

  throw providerError(lastReason);
}

/**
 * Evaluates Exa-discovered research sources against the business profile using Google Gemini
 * and proposes original, deduplicated blog topics with SEO & outline metadata.
 * Never invents search volume, traffic statistics, or trend metrics.
 */
export async function evaluateTopicsWithGemini(input: {
  profile: DiscoveryProfileData;
  sources: ExaResearchSource[];
  existingTitles: string[];
  recentCategoryCounts?: Record<string, number>;
  includeKeywords?: string[];
  excludeKeywords?: string[];
  count: number;
}): Promise<EvaluatedTopicProposal[]> {
  const systemInstruction = [
    "You are an expert B2B SEO content strategist.",
    "Analyse the provided research sources and business profile to propose original, non-duplicate blog topics.",
    "STRICT RULES:",
    "- Propose original topics relevant to the business; NEVER copy or rewrite an external article verbatim.",
    "- Avoid all topics in existingTitlesToAvoid (including close semantic duplicates or overlapping angles).",
    "- Maximize topic diversity across businessProfile.categories; prioritize categories with lower counts in recentCategoryCounts so we do not repeat similar topics.",
    "- If includeKeywords are provided, weave them naturally into relevant proposals. Strictly avoid any topic matching excludeKeywords.",
    "- NEVER invent search volume numbers, monthly traffic statistics, CPC, or trend percentages. Do not mention fake metrics.",
    "- Only cite supportingUrls that appear verbatim in the provided research sources.",
    "- Score each topic transparently across 5 dimensions (each 0-20): nicheRelevance, audienceRelevance, serviceRelevance, contentOpportunity, researchQuality. Their sum is relevanceScore (0-100).",
    "- Return strict JSON matching: { \"topics\": [ ... ] }.",
  ].join("\n");

  const includeList = [...(input.profile.includedKeywords ?? []), ...(input.includeKeywords ?? [])].filter(Boolean);
  const excludeList = [...(input.profile.excludedKeywords ?? []), ...(input.excludeKeywords ?? [])].filter(Boolean);

  const userPrompt = JSON.stringify(
    {
      requestedCount: input.count,
      businessProfile: input.profile,
      includeKeywords: includeList,
      excludeKeywords: excludeList,
      recentCategoryCounts: input.recentCategoryCounts ?? {},
      existingTitlesToAvoid: input.existingTitles.slice(0, 80),
      researchSources: input.sources.map((s) => ({
        url: s.url,
        title: s.title,
        publisher: s.publisher,
        publishedDate: s.publishedDate,
        snippet: s.snippet,
      })),
      outputSchemaPerTopic: {
        title: "Suggested original blog title (compelling, clear, SEO-friendly)",
        description: "1-2 sentence topic description",
        category: "Must match one of businessProfile.categories, rotating across categories for diversity",
        relevanceReason: "Why this topic is relevant to our website, products, and buyers",
        targetAudience: "Specific persona(s) from businessProfile.targetAudience",
        searchIntent: "One of: Informational, Commercial, Transactional, Navigational",
        primaryKeyword: "Single primary SEO keyword",
        secondaryKeywords: ["2 to 4 secondary SEO keywords"],
        contentOpportunity: "What gap or angle makes this valuable (without inventing traffic numbers)",
        scoreBreakdown: {
          nicheRelevance: "Integer 0-20: fit with website niche & industry",
          audienceRelevance: "Integer 0-20: fit with target B2B revenue audience",
          serviceRelevance: "Integer 0-20: natural alignment with Insyder products/services",
          contentOpportunity: "Integer 0-20: originality & editorial gap value",
          researchQuality: "Integer 0-20: strength & credibility of supporting researchSources",
        },
        supportingUrls: ["1 to 3 URLs from researchSources"],
        outline: ["4 to 6 clear H2 section headings for the article outline"],
      },
    },
    null,
    2,
  );

  const parsed = await callGeminiJson<{ topics?: unknown[] }>(systemInstruction, userPrompt);
  const items = Array.isArray(parsed.topics) ? parsed.topics : [];
  const validSourceUrls = new Set(input.sources.map((s) => s.url));
  const clamp20 = (v: unknown, fallback = 15) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(20, Math.max(0, Math.round(n))) : fallback;
  };

  const results: EvaluatedTopicProposal[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const title = String(obj.title ?? "").trim();
    const description = String(obj.description ?? "").trim();
    if (!title || !description) continue;

    const sbRaw = (obj.scoreBreakdown && typeof obj.scoreBreakdown === "object"
      ? obj.scoreBreakdown
      : {}) as Record<string, unknown>;
    const scoreBreakdown: TopicScoreBreakdown = {
      nicheRelevance: clamp20(sbRaw.nicheRelevance, 15),
      audienceRelevance: clamp20(sbRaw.audienceRelevance, 15),
      serviceRelevance: clamp20(sbRaw.serviceRelevance, 14),
      contentOpportunity: clamp20(sbRaw.contentOpportunity, 15),
      researchQuality: clamp20(sbRaw.researchQuality, 15),
    };
    const breakdownSum =
      scoreBreakdown.nicheRelevance +
      scoreBreakdown.audienceRelevance +
      scoreBreakdown.serviceRelevance +
      scoreBreakdown.contentOpportunity +
      scoreBreakdown.researchQuality;
    const scoreRaw = Number(obj.relevanceScore);
    const relevanceScore = Object.keys(sbRaw).length > 0
      ? breakdownSum
      : Number.isFinite(scoreRaw)
        ? Math.min(100, Math.max(0, Math.round(scoreRaw)))
        : breakdownSum;

    const supportingUrls = Array.isArray(obj.supportingUrls)
      ? obj.supportingUrls.map((u) => String(u).trim()).filter((u) => validSourceUrls.has(u))
      : [];

    const outline = Array.isArray(obj.outline)
      ? obj.outline.map((h) => String(h).trim()).filter(Boolean).slice(0, 8)
      : [];

    const secondaryKeywords = Array.isArray(obj.secondaryKeywords)
      ? obj.secondaryKeywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 6)
      : [];

    results.push({
      title,
      description,
      category: String(obj.category ?? input.profile.categories[0] ?? "Insights").trim(),
      relevanceReason: String(obj.relevanceReason ?? "").trim(),
      targetAudience: String(obj.targetAudience ?? input.profile.targetAudience).trim(),
      searchIntent: String(obj.searchIntent ?? "Informational").trim(),
      primaryKeyword: String(obj.primaryKeyword ?? input.profile.primaryKeywords[0] ?? "account intelligence").trim(),
      secondaryKeywords,
      contentOpportunity: String(obj.contentOpportunity ?? "").trim(),
      relevanceScore,
      scoreBreakdown,
      supportingUrls,
      outline,
    });
  }

  return results.slice(0, input.count);
}

export type GeneratedArticleResult = {
  title: string;
  slug: string;
  excerpt: string;
  contentMd: string;
  seoTitle: string;
  seoDescription: string;
  primaryKeyword: string;
  secondaryKeywords: string[];
  searchIntent: string;
  suggestedInternalLinks: Array<{ label: string; path: string }>;
  featuredImageDescription: string;
  featuredImageAlt: string;
  unverifiedClaims: string[];
};

export type EditorialQualityReview = {
  overallScore: number;
  disclaimer: string;
  criteria: Array<{ name: string; score: number; notes: string }>;
  issues: string[];
  suggestedCorrections: string[];
  unsupportedClaims: string[];
  reviewedAt: string;
};

/**
 * Generates an original, research-backed long-form Markdown blog post from a reviewed topic
 * using Google Gemini, grounded in Exa research sources and verified Insyder capabilities.
 */
export async function generateBlogArticleWithGemini(input: {
  profile: DiscoveryProfileData;
  brandContext: string;
  researchSources: ExaResearchSource[];
  instruction?: string;
  topic: {
    title: string;
    description: string | null;
    category: string | null;
    relevanceReason: string | null;
    targetAudience: string | null;
    searchIntent: string | null;
    primaryKeyword: string | null;
    secondaryKeywords: string[];
    outline: string[];
    supportingUrls: string[];
  };
}): Promise<GeneratedArticleResult> {
  const systemInstruction = [
    `You are a senior B2B editorial writer for ${input.profile.websiteName} (https://insyderlabs.com/).`,
    "Write an original, deeply practical, research-backed long-form article for B2B revenue teams (SDRs, AEs, Sales Leaders, RevOps, Account Researchers).",
    "",
    "WRITING QUALITY & STYLE RULES:",
    "- Authoritative, informative, natural B2B editorial prose. Vary sentence structure; avoid unnecessary bullet lists and excessive short paragraphs.",
    "- NEVER use generic AI clichés such as: 'In today's rapidly evolving landscape', 'In the ever-changing business world', 'It is important to note that', 'Let's dive into', 'Unlock the power of', or 'Game-changing solution'.",
    "- Do NOT copy or closely paraphrase the research sources. Synthesize original insights.",
    "- NEVER fabricate statistics, surveys, quotes, company announcements, or customer case studies.",
    "- Cite verifiable claims inline with Markdown links [Source Title](url) using ONLY URLs from researchSources. Do NOT append a bibliography at the end.",
    "- Distinguish factual evidence from analysis and recommendations.",
    "- When discussing buying signals, explicitly distinguish between an observed event, a potential buying signal, and a confirmed purchase intention—never present a signal as proof of purchase readiness.",
    "- Include a meaningful Markdown comparison table or framework only if it genuinely clarifies the topic (do not repeat surrounding prose).",
    "- Include a natural, non-promotional section connecting the topic to Insyder's verified capabilities (never invent features), followed by a strong conclusion, 3-4 relevant FAQs (## Frequently Asked Questions), and a tailored CTA at the end inspired by: 'Turn meaningful buying signals into actionable sales opportunities. Discover how Insyder helps revenue teams identify relevant enterprise accounts and prioritize their outreach.'",
    "- Do NOT repeat the H1 title at the top of the article Markdown (the page renders H1 from `title`).",
    "- Only suggest internal links from verifiedInsyderPages.",
    "",
    "OUTPUT FORMAT (follow this exact two-part delimiter format, do NOT put the Markdown inside JSON):",
    "===METADATA_JSON===",
    "{ ...JSON matching metadataSchema... }",
    "===ARTICLE_MARKDOWN===",
    "...1,100 to 1,700 words of clean Markdown (## H2 and ### H3 sections, optional table, FAQs, contextual Insyder section, tailored CTA)...",
  ].join("\n");

  const userPrompt = JSON.stringify(
    {
      businessProfile: input.profile,
      verifiedInsyderContext: input.brandContext,
      verifiedInsyderPages: INSYDER_VERIFIED_PAGES,
      topicBrief: input.topic,
      additionalInstruction: input.instruction || undefined,
      researchSources: input.researchSources.map((s) => ({
        url: s.url,
        title: s.title,
        publishedDate: s.publishedDate,
        snippet: s.snippet,
      })),
      metadataSchema: {
        title: "SEO-friendly H1 article title",
        slug: "url-friendly-kebab-case-slug",
        excerpt: "Engaging 1-2 sentence summary (max 240 chars)",
        seoTitle: "SEO meta title (max 65 chars)",
        metaDescription: "SEO meta description (max 155 chars)",
        primaryKeyword: "Primary SEO keyword",
        secondaryKeywords: ["2 to 5 secondary keywords"],
        searchIntent: "Informational | Commercial | Transactional | Navigational",
        suggestedInternalLinks: [{ label: "Anchor text", path: "/discover" }],
        featuredImageDescription: "Concrete visual description for a clean editorial cover image",
        featuredImageAlt: "Accessible alt text for the cover image",
        unverifiedClaims: ["Any claim in the draft that lacks independent source verification, or empty array"],
      },
    },
    null,
    2,
  );

  const { text: rawOutput } = await callGeminiRaw(systemInstruction, userPrompt, "text/plain", 0.5);
  const mdMarker = "===ARTICLE_MARKDOWN===";
  const metaMarker = "===METADATA_JSON===";
  const mdIdx = rawOutput.indexOf(mdMarker);

  let parsed: Record<string, unknown> = {};
  let contentMd = "";

  if (mdIdx !== -1) {
    const metaPart = rawOutput.slice(0, mdIdx).replace(metaMarker, "").trim();
    parsed = tryParseGeminiJson<Record<string, unknown>>(metaPart) ?? {};
    contentMd = rawOutput.slice(mdIdx + mdMarker.length).trim();
  } else {
    const jsonFallback = tryParseGeminiJson<Record<string, unknown>>(rawOutput);
    if (jsonFallback) {
      parsed = jsonFallback;
      contentMd = String(jsonFallback.contentMd ?? "").trim();
    } else {
      contentMd = rawOutput.trim();
    }
  }

  contentMd = contentMd.replace(/^#\s+[^\n]+\n+/, "").trim();
  if (contentMd.length < 300) {
    throw providerError("Gemini returned insufficient article content.");
  }

  const title = String(parsed.title ?? input.topic.title).trim();
  const excerpt = String(parsed.excerpt ?? input.topic.description ?? title).trim().slice(0, 300);
  const validPaths = new Set<string>(INSYDER_VERIFIED_PAGES.map((p) => p.path));

  const suggestedInternalLinks = Array.isArray(parsed.suggestedInternalLinks)
    ? parsed.suggestedInternalLinks
        .filter((l): l is { label?: unknown; path?: unknown } => Boolean(l && typeof l === "object"))
        .map((l) => ({
          label: String(l.label ?? "").trim(),
          path: String(l.path ?? "").trim(),
        }))
        .filter((l) => l.label && validPaths.has(l.path))
    : [];

  return {
    title,
    slug: String(parsed.slug ?? "").trim(),
    excerpt,
    contentMd,
    seoTitle: String(parsed.seoTitle ?? title).trim().slice(0, 200),
    seoDescription: String(parsed.metaDescription ?? parsed.seoDescription ?? excerpt).trim().slice(0, 160),
    primaryKeyword: String(parsed.primaryKeyword ?? input.topic.primaryKeyword ?? "").trim(),
    secondaryKeywords: Array.isArray(parsed.secondaryKeywords)
      ? parsed.secondaryKeywords.map((k) => String(k).trim()).filter(Boolean)
      : input.topic.secondaryKeywords,
    searchIntent: String(parsed.searchIntent ?? input.topic.searchIntent ?? "Informational").trim(),
    suggestedInternalLinks,
    featuredImageDescription: String(parsed.featuredImageDescription ?? "").trim(),
    featuredImageAlt: String(parsed.featuredImageAlt ?? title).trim(),
    unverifiedClaims: Array.isArray(parsed.unverifiedClaims)
      ? parsed.unverifiedClaims.map((c) => String(c).trim()).filter(Boolean)
      : [],
  };
}

/**
 * Performs a separate AI editorial quality evaluation of a generated or edited blog article.
 * Flags unsupported claims and missing research rather than silently accepting them.
 */
export async function reviewBlogQualityWithGemini(input: {
  profile: DiscoveryProfileData;
  brandContext: string;
  article: {
    title: string;
    excerpt: string;
    contentMd: string;
    seoTitle: string | null;
    seoDescription: string | null;
    primaryKeyword?: string;
    secondaryKeywords?: string[];
  };
  researchSources: ExaResearchSource[];
}): Promise<EditorialQualityReview> {
  const systemInstruction = [
    "You are a strict B2B managing editor performing an independent editorial quality review.",
    "Evaluate the article honestly against the 10 criteria and the provided researchSources.",
    "Flag any unsupported claims, fabricated-sounding statistics, generic AI clichés, keyword stuffing, or unverified Insyder product claims.",
    "Return strict JSON.",
  ].join("\n");

  const userPrompt = JSON.stringify(
    {
      businessProfile: input.profile,
      verifiedInsyderContext: input.brandContext,
      article: input.article,
      researchSources: input.researchSources.map((s) => ({ url: s.url, title: s.title, snippet: s.snippet })),
      evaluateCriteria: [
        "Topic relevance",
        "Research quality",
        "Factual accuracy",
        "Originality",
        "Content depth",
        "Practical usefulness",
        "Readability",
        "SEO completeness",
        "Brand alignment",
        "Conversion relevance",
      ],
      outputSchema: {
        overallScore: "Integer 0-100",
        criteria: [{ name: "Criterion name", score: "Integer 0-100", notes: "Specific editorial note" }],
        issues: ["List of specific issues found"],
        suggestedCorrections: ["Actionable corrections the editor should make"],
        unsupportedClaims: ["Claims in the article not backed by researchSources"],
      },
    },
    null,
    2,
  );

  const parsed = await callGeminiJson<Record<string, unknown>>(systemInstruction, userPrompt);
  const rawScore = Number(parsed.overallScore);

  return {
    overallScore: Number.isFinite(rawScore) ? Math.min(100, Math.max(0, Math.round(rawScore))) : 70,
    disclaimer:
      "AI editorial score is an assistive check only — it is not proof of factual accuracy or originality. Always verify cited sources before publishing.",
    criteria: Array.isArray(parsed.criteria)
      ? parsed.criteria
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
          .map((c) => ({
            name: String(c.name ?? "").trim(),
            score: Math.min(100, Math.max(0, Math.round(Number(c.score) || 0))),
            notes: String(c.notes ?? "").trim(),
          }))
      : [],
    issues: Array.isArray(parsed.issues) ? parsed.issues.map((i) => String(i).trim()).filter(Boolean) : [],
    suggestedCorrections: Array.isArray(parsed.suggestedCorrections)
      ? parsed.suggestedCorrections.map((s) => String(s).trim()).filter(Boolean)
      : [],
    unsupportedClaims: Array.isArray(parsed.unsupportedClaims)
      ? parsed.unsupportedClaims.map((u) => String(u).trim()).filter(Boolean)
      : [],
    reviewedAt: new Date().toISOString(),
  };
}

/**
 * Regenerates a single H2 section of an existing Markdown article using Gemini,
 * grounded in stored research sources and verified Insyder positioning.
 */
export async function regenerateBlogSectionWithGemini(input: {
  profile: DiscoveryProfileData;
  brandContext: string;
  researchSources: ExaResearchSource[];
  articleTitle: string;
  sectionHeading: string;
  currentSectionMd: string;
  instruction?: string;
}): Promise<{ sectionMd: string }> {
  const systemInstruction = [
    "You are a senior B2B editorial writer for Insyder (https://insyderlabs.com/).",
    "Rewrite ONLY the requested section of the blog post.",
    "RULES:",
    "- Start the returned Markdown with the exact H2 heading: `## " + input.sectionHeading + "`.",
    "- Sound like authoritative B2B industry editorial writing. Avoid generic AI clichés ('In today's rapidly evolving landscape', 'Let's dive into', 'Unlock the power of', 'Game-changing').",
    "- Never fabricate statistics, surveys, case studies, or Insyder features.",
    "- Distinguish observed events vs potential buying signals vs confirmed purchase intention where applicable.",
    "- Return strict JSON: { \"sectionMd\": \"## ...\" }.",
  ].join("\n");

  const userPrompt = JSON.stringify(
    {
      articleTitle: input.articleTitle,
      sectionHeading: input.sectionHeading,
      currentSectionMd: input.currentSectionMd,
      editorialInstruction: input.instruction?.trim() || "Improve depth, clarity, concrete B2B examples, and editorial flow.",
      verifiedInsyderContext: input.brandContext,
      researchSources: input.researchSources.map((s) => ({
        title: s.title,
        publisher: s.publisher,
        url: s.url,
        publishedDate: s.publishedDate,
        snippet: s.snippet,
      })),
    },
    null,
    2,
  );

  const parsed = await callGeminiJson<{ sectionMd?: string }>(systemInstruction, userPrompt);
  const sectionMd = String(parsed.sectionMd ?? "").trim();
  if (!sectionMd) {
    throw providerError("Gemini returned an empty section.");
  }
  return { sectionMd };
}
