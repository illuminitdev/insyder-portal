import type { OfferItem } from "../../providers/research/types.js";
import { classifySignal } from "./classifySignal.js";

export type SignalOpportunity = {
  productName: string;
  productDescription: string | null;
  angle: string;
};

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "your", "their", "our",
  "are", "was", "were", "will", "have", "has", "can", "all", "any", "new", "more",
  "than", "also", "across", "using", "based", "help", "helps", "support", "supports",
  "solution", "solutions", "service", "services", "product", "products", "company",
]);

function tokenize(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function lowerFirst(text: string): string {
  if (!text) return text;
  // Keep acronyms like "AI", "HPC", "SOC 2" uppercase
  if (/^[A-Z]{2,}/.test(text)) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function parseOfferItems(rawJson: string | null | undefined, offering: string | null | undefined): OfferItem[] {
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
  signalText: string,
  category: string,
  signalKind: string,
): number {
  let score = 0;
  for (const w of tokenize(product.name)) {
    if (signalText.includes(w)) score += 3;
  }
  for (const w of tokenize(product.bestFor)) {
    if (signalText.includes(w)) score += 2;
  }
  for (const w of tokenize(product.description)) {
    if (signalText.includes(w)) score += 1;
  }
  for (const w of tokenize(product.proofPoints)) {
    if (signalText.includes(w)) score += 1;
  }

  const prodText = `${product.name} ${product.description} ${product.bestFor ?? ""}`.toLowerCase();
  if (category === "hiring" && /recruit|staff|talent|hiring|workforce|placement|team|engineer/.test(prodText)) {
    score += 2;
  }
  if (category === "cloud_migration" && /cloud|migrat|aws|azure|gcp|moderniz/.test(prodText)) {
    score += 2;
  }
  if (
    (category === "infrastructure_investment" || signalKind === "compute" || signalKind === "refresh") &&
    /infra|compute|server|data cent|storage|network|hardware|hpc|gpu|cloud/.test(prodText)
  ) {
    score += 2;
  }
  if (
    (category === "digital_transformation" || category === "technology_adoption") &&
    /software|platform|autom|integrat|ai|data|digital|security/.test(prodText)
  ) {
    score += 2;
  }
  if (signalKind === "procurement" && /tender|procurement|enterprise|compliance|sla|managed/.test(prodText)) {
    score += 2;
  }
  return score;
}

/**
 * Matches a buying signal/evidence item to the most relevant product the customer sells
 * and produces a concrete outreach angle connecting the two.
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
  const products = parseOfferItems(input.offerItemsJson, input.offering);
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
    signalKind,
    input.evidence.eventType,
    classification.category,
    classification.focusArea,
    classification.role,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  let best = products[0]!;
  let bestScore = -1;
  for (const product of products) {
    const s = scoreProductAgainstSignal(product, signalText, classification.category, signalKind);
    if (s > bestScore) {
      bestScore = s;
      best = product;
    }
  }

  let signalHook: string;
  switch (classification.category) {
    case "hiring":
      signalHook = `their hiring${classification.role ? ` for ${classification.role}` : ""}`;
      break;
    case "cloud_migration":
      signalHook = `their ${classification.focusArea || "cloud migration"}`;
      break;
    case "infrastructure_investment":
      signalHook = `their ${classification.focusArea || "infrastructure investment"}`;
      break;
    case "leadership_change":
      signalHook = `${classification.focusArea ? `${classification.focusArea}'s appointment` : "the leadership transition"}${classification.role ? ` as ${classification.role}` : ""}`;
      break;
    case "company_expansion":
      signalHook = `their ${classification.focusArea || "expansion"}`;
      break;
    case "digital_transformation":
      signalHook = "their digital transformation initiative";
      break;
    case "technology_adoption":
      signalHook = `their ${classification.focusArea || "technology adoption"}`;
      break;
    default: {
      const kindLabel = signalKind !== "web_signal" ? signalKind.replace(/_/g, " ") : "recent";
      signalHook = input.evidence.sourceTitle
        ? `the ${kindLabel} signal (${truncate(input.evidence.sourceTitle, 65)})`
        : `this ${kindLabel} signal`;
      break;
    }
  }

  const valueHook = best.bestFor?.trim() || (best.description?.trim() && best.description.trim() !== best.name.trim() ? truncate(best.description.trim(), 120) : "");
  const proof = best.proofPoints?.trim() ? ` Proof point: ${truncate(best.proofPoints.trim(), 90)}.` : "";
  const angle = valueHook
    ? `Lead with ${best.name} tied to ${signalHook} — position it for ${lowerFirst(valueHook.replace(/\.$/, ""))}.${proof}`
    : `Lead with ${best.name} tied to ${signalHook}.${proof}`;

  return {
    productName: best.name.trim(),
    productDescription: best.description?.trim() || null,
    angle,
  };
}
