import type { SignalOpportunity } from "../../db/schema/index.js";
import type { OfferItem } from "../../providers/research/types.js";
import { classifySignal } from "./classifySignal.js";

const NO_FIT: SignalOpportunity = { productName: null, productDescription: null, angle: null };

/** One product-name word, one "best for" word or a matching signal category is enough; one description word is not */
const MIN_FIT_SCORE = 2;

/** Words too common in business text to show that a product fits a signal */
const GENERIC_WORDS = [
  "the", "and", "for", "with", "that", "this", "from", "into", "your", "their", "our", "its", "who", "how",
  "are", "was", "were", "will", "have", "has", "can", "all", "any", "new", "more", "not", "but", "you", "they",
  "than", "also", "across", "using", "use", "based", "help", "support", "need", "want", "make", "get",
  "solution", "service", "product", "company", "companies", "business", "businesses", "organisation", "organization",
  "enterprise", "firm", "team", "customer", "client", "people", "partner", "provider", "industry", "industries", "sector",
  "technology", "technologies", "system", "data", "centre", "site", "management", "managed", "manager", "operation",
  "project", "work", "working", "plan", "change", "process", "end", "full", "time", "day", "week", "month", "year",
  "global", "national", "local", "world", "large", "small", "high", "fast", "best", "leading", "quality", "growing",
  "web", "signal", "news", "announced", "announces", "today",
];

/** Light stemming, so "migrating" matches "migration" and "servers" matches "server" */
function stem(word: string): string {
  const base = word.replace(/(?:ations?|ments?|ions?|ings?|ed|es|s)$/, "");
  return (base.length >= 4 ? base : word.length > 3 ? word.replace(/s$/, "") : word).replace(/e$/, "");
}

const STOP_STEMS = new Set(GENERIC_WORDS.map(stem));
/** Two-letter terms that carry meaning */
const SHORT_TERMS = new Set(["ai", "hr"]);

/** Whole words of a text, stemmed and without generic ones */
function terms(text: string | null | undefined): Set<string> {
  const words = (text ?? "")
    .toLowerCase()
    .replace(/\bcenter(s?)\b/g, "centre$1")
    // Kept as one term: "data centre" says something, "data" and "centre" alone don't
    .replace(/\bdata[\s-]?centres?\b/g, "datacentre")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 || SHORT_TERMS.has(w));
  return new Set(words.map(stem).filter((w) => !STOP_STEMS.has(w)));
}

function withoutPhrase(text: string, phrase: string): string {
  const escaped = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return escaped ? text.replace(new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "gi"), " ") : text;
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/** "a GPU facility in Leeds" → "GPU facility in Leeds", so it reads well after "their" */
function nounPhrase(focus: string | undefined, fallback: string): string {
  const clean = (focus ?? "").trim().replace(/^(?:(?:its|their|our|a|an|the)\s+)+/i, "");
  if (!clean || /^(?:that|it|in|on|to|how|why|as|will|is)\b/i.test(clean)) return fallback;
  return truncate(clean, 80);
}

/** The products in Settings, else the offering text as a single product; empty when neither is filled in */
export function parseSellableProducts(rawJson: string | null | undefined, offering: string | null | undefined): OfferItem[] {
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (x): x is OfferItem =>
            Boolean(x && typeof x === "object" && typeof (x as OfferItem).name === "string" && (x as OfferItem).name.trim()),
        );
        if (valid.length > 0) return valid;
      }
    } catch {
      // ignore malformed JSON
    }
  }
  const fallback = offering?.trim();
  if (!fallback) return [];
  const firstClause = fallback.split(/[.\n]/)[0]?.trim() || fallback;
  return [{ name: truncate(firstClause, 70), description: fallback }];
}

function scoreProductAgainstSignal(
  product: OfferItem,
  signalTerms: Set<string>,
  category: string,
  signalKind: string,
): number {
  const hits = (text: string | null | undefined) => [...terms(text)].filter((t) => signalTerms.has(t)).length;
  let score = 3 * hits(product.name) + 2 * hits(product.bestFor) + hits(product.description) + hits(product.proofPoints);

  const prodText = `${product.name} ${product.description ?? ""} ${product.bestFor ?? ""}`.toLowerCase();
  if (category === "hiring" && /\b(?:recruit|staffing|talent|hiring|workforce)/.test(prodText)) {
    score += 2;
  }
  if (category === "cloud_migration" && /\b(?:cloud|migrat|aws|azure|gcp)/.test(prodText)) {
    score += 2;
  }
  if (
    (category === "infrastructure_investment" || signalKind === "compute" || signalKind === "refresh") &&
    /\b(?:infrastructure|compute|servers?\b|data cent|storage|networks?\b|networking|hardware|hpc|gpu|cloud)/.test(prodText)
  ) {
    score += 2;
  }
  if (
    (category === "digital_transformation" || category === "technology_adoption") &&
    /\b(?:software|automat|integration|ai\b|digital)/.test(prodText)
  ) {
    score += 2;
  }
  return score;
}

/**
 * Keyword matching, used only when no AI key is configured (see aiSignalOpportunity.ts).
 * Matches a buying signal/evidence item to the most relevant product the customer sells
 * and produces a concrete outreach angle connecting the two.
 * When no product clearly fits, the names are null, rather than recommending an unrelated product.
 * Returns null when the workspace has not configured any products or offering.
 */
export function buildSignalOpportunity(input: {
  companyName: string;
  signal?: { kind: string; observedFact: string | null; hypothesis: string | null };
  evidence: {
    sourceTitle: string | null;
    excerpt: string | null;
    publisher: string | null;
    sourceUrl: string;
    eventType?: string | null;
  };
  offerItemsJson?: string | null;
  offering?: string | null;
}): SignalOpportunity | null {
  const products = parseSellableProducts(input.offerItemsJson, input.offering);
  if (products.length === 0) return null;

  const classification = classifySignal({
    rawExcerpt: input.evidence.excerpt,
    sourceTitle: input.evidence.sourceTitle,
    publisher: input.evidence.publisher,
    canonicalUrl: input.evidence.sourceUrl,
    companyName: input.companyName,
    offering: input.offering,
  });

  const signalKind = input.signal?.kind ?? "web_signal";
  const signalText = [
    input.evidence.sourceTitle,
    input.evidence.excerpt,
    input.signal?.observedFact,
    // Placeholder kinds say how the source was found, not what happened
    /^(?:web_signal|webset_match|lookalike|other)$/.test(signalKind) ? null : signalKind,
    input.evidence.eventType,
    classification.role,
  ]
    .filter(Boolean)
    .join(" ");
  // "Acme Cloud" being named in its own news doesn't make every signal about cloud
  const signalTerms = terms(withoutPhrase(signalText, input.companyName));

  let best: OfferItem | null = null;
  let bestScore = MIN_FIT_SCORE - 1;
  for (const product of products) {
    const s = scoreProductAgainstSignal(product, signalTerms, classification.category, signalKind);
    if (s > bestScore) {
      bestScore = s;
      best = product;
    }
  }
  if (!best) return NO_FIT;

  let signalHook: string;
  switch (classification.category) {
    case "hiring":
      signalHook = `their hiring${classification.role ? ` for ${classification.role}` : ""}`;
      break;
    case "cloud_migration":
      signalHook = `their ${nounPhrase(classification.focusArea, "cloud migration")}`;
      break;
    case "infrastructure_investment":
      signalHook = `their ${nounPhrase(classification.focusArea, "infrastructure investment")}`;
      break;
    case "leadership_change":
      signalHook = `${classification.focusArea ? `${classification.focusArea}'s appointment` : "the leadership transition"}${classification.role ? ` as ${classification.role}` : ""}`;
      break;
    case "company_expansion":
      signalHook = `their ${nounPhrase(classification.focusArea, "expansion")}`;
      break;
    case "digital_transformation":
      signalHook = "their digital transformation initiative";
      break;
    case "technology_adoption":
      signalHook = `their ${nounPhrase(classification.focusArea, "technology adoption")}`;
      break;
    default: {
      const kindLabel = /^(?:web_signal|webset_match|lookalike|other)$/.test(signalKind) ? "recent" : signalKind.replace(/_/g, " ");
      signalHook = input.evidence.sourceTitle
        ? `the ${kindLabel} signal (${truncate(input.evidence.sourceTitle, 65)})`
        : `this ${kindLabel} signal`;
      break;
    }
  }

  const sentence = (label: string, text: string | null | undefined, max: number) =>
    text?.trim() ? ` ${label}: ${truncate(text, max).replace(/\.$/, "")}.` : "";
  const description = best.description?.trim() !== best.name.trim() ? best.description : null;
  const value = sentence("Best for", best.bestFor, 120) || sentence("What it offers", description, 120);
  const angle = `Lead with ${best.name.trim()}, tied to ${signalHook}.${value}${sentence("Proof point", best.proofPoints, 90)}`;

  return {
    productName: best.name.trim(),
    productDescription: best.description?.trim() || null,
    angle,
  };
}
