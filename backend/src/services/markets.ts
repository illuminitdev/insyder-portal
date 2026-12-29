import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Exa } from "exa-js";
import { getEnv, isExaConfigured } from "../config/env.js";
import { getDb } from "../db/client.js";
import {
  accounts,
  activities,
  emailMessages,
  marketAccounts,
  marketPreviews,
  markets,
  monitors,
  opportunities,
  researchRuns,
  tasks,
  users,
  type MarketCriteria,
  type MarketFilterState,
} from "../db/schema/index.js";
import { conflict, notFound, unprocessable } from "../utils/errors.js";
import { newId } from "../utils/ids.js";
import { companyDomain, normalizeCountry, normalizeWebsite } from "../utils/normalize.js";
import { reconcileUsage, refundResearchBudget, reserveResearchBudget } from "./budget.js";
import { persistNormalizedEvidence } from "./evidence.js";
import { createMonitorFromAccounts } from "./monitors.js";
import { activeSuppressionSet } from "./suppressions.js";
import { getBoss, JOB_MARKET_CREATE, wakeWorkers } from "../jobs/queue.js";

export type CsvImportRowInput = {
  accountId?: string | null;
  company: string;
  domain?: string | null;
  country?: string | null;
  industry?: string | null;
  sizeBand?: string | null;
};

export type CsvPreviewResult = {
  additions: Array<{ company: string; domain: string | null; country: string | null; existingAccountId: string | null }>;
  duplicates: Array<{ company: string; domain: string | null; reason: string }>;
  exclusions: Array<{ company: string; domain: string | null; reason: string }>;
  rowErrors: Array<{ row: number; company: string; message: string }>;
  ambiguousSubsidiaries: Array<{ company: string; domain: string | null; country: string | null; reason: string }>;
};

async function suggestCriteriaWithExa(offerText: string, website: string | null): Promise<Partial<MarketCriteria>> {
  let combinedText = offerText;
  let exaClient: Exa | null = null;
  if (isExaConfigured()) {
    exaClient = new Exa(getEnv().EXA_API_KEY.trim());
    if (website) {
      try {
        const res = await exaClient.getContents([website], { text: { maxCharacters: 1500 } });
        const pageText = (res.results?.[0] as { text?: string } | undefined)?.text ?? "";
        if (pageText) combinedText = `${offerText} ${pageText}`.trim();
      } catch {
        // Best-effort Exa website lookup
      }
    }
  }

  // Try structured extraction via Exa Answer when configured
  let aiProducts: string[] = [];
  let aiTechnologies: string[] = [];
  let aiIndustries: string[] = [];
  let aiCountries: string[] = [];
  let aiSizeBands: string[] = [];

  if (exaClient && combinedText.trim().length > 0) {
    try {
      const ans = await exaClient.answer(
        `Extract target market criteria from this B2B offer/website text:\n${combinedText.slice(0, 2000)}`,
        {
          text: false,
          systemPrompt:
            "Return strict JSON only with arrays: products, technologies, industries, countries (2-letter ISO codes like GB, US, DE, IN), sizeBands (from 1-50, 51-200, 201-1000, 1000+).",
          outputSchema: {
            type: "object",
            properties: {
              products: { type: "array", items: { type: "string" } },
              technologies: { type: "array", items: { type: "string" } },
              industries: { type: "array", items: { type: "string" } },
              countries: { type: "array", items: { type: "string" } },
              sizeBands: { type: "array", items: { type: "string" } },
            },
          },
        },
      );
      let parsedObj: Record<string, unknown> | null = null;
      if (typeof ans.answer === "string") {
        const cleaned = ans.answer.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
        const s = cleaned.indexOf("{");
        const e = cleaned.lastIndexOf("}");
        if (s >= 0 && e > s) parsedObj = JSON.parse(cleaned.slice(s, e + 1)) as Record<string, unknown>;
      } else if (ans.answer && typeof ans.answer === "object") {
        parsedObj = ans.answer as Record<string, unknown>;
      }
      if (parsedObj) {
        const strArr = (v: unknown) =>
          Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 6) : [];
        aiProducts = strArr(parsedObj.products);
        aiTechnologies = strArr(parsedObj.technologies);
        aiIndustries = strArr(parsedObj.industries);
        aiCountries = strArr(parsedObj.countries);
        aiSizeBands = strArr(parsedObj.sizeBands);
      }
    } catch {
      // Fall back to deterministic extraction
    }
  }

  const lower = combinedText.toLowerCase();
  const industries: string[] = [...aiIndustries];
  if (industries.length === 0) {
    if (/health|medical|wellness|clinic|hospital/.test(lower)) industries.push("Healthcare");
    if (/manufactur|factory|industrial|plant/.test(lower)) industries.push("Manufacturing");
    if (/cloud|data center|colocation|connectivity|network|infra/.test(lower)) industries.push("Infrastructure");
    if (/ai|machine learning|analytics|software|saas/.test(lower)) industries.push("Technology");
    if (/finance|bank|fintech|insurance/.test(lower)) industries.push("Financial Services");
    if (industries.length === 0) industries.push("Technology", "Enterprise");
  }

  const countries: string[] = [...aiCountries];
  if (countries.length === 0) {
    if (/\b(uk|united kingdom|britain|london)\b/.test(lower)) countries.push("GB");
    if (/\b(us|usa|united states|america)\b/.test(lower)) countries.push("US");
    if (/\b(india|indian|bharat|bangalore|mumbai|delhi)\b/.test(lower)) countries.push("IN");
    if (/\b(germany|deutschland|berlin|munich)\b/.test(lower)) countries.push("DE");
    if (/\b(france|paris)\b/.test(lower)) countries.push("FR");
    if (countries.length === 0) countries.push("GB", "US");
  }

  const sizeBands =
    aiSizeBands.length > 0
      ? aiSizeBands
      : /\b(enterprise|global|large|1000\+)\b/.test(lower)
        ? ["201-1000", "1000+"]
        : ["51-200", "201-1000"];

  const products: string[] = [...aiProducts];
  if (products.length === 0) {
    const productKeywords: Array<[RegExp, string]> = [
      [/sd-wan|network|connectivity|wan|wifi|fiber/, "Managed Network & Connectivity"],
      [/security|cyber|soc|zero trust|firewall|iam/, "Cybersecurity & Compliance"],
      [/cloud|kubernetes|devops|hosting|iaas/, "Cloud Infrastructure"],
      [/erp|crm|billing|workflow|automation/, "Enterprise Workflow Software"],
      [/ai|analytics|data platform|bi|ml/, "AI & Data Analytics"],
    ];
    for (const [re, label] of productKeywords) {
      if (re.test(lower)) products.push(label);
    }
    if (products.length === 0 && offerText.trim()) {
      products.push(offerText.trim().slice(0, 60));
    }
  }

  const technologies: string[] = [...aiTechnologies];
  if (technologies.length === 0) {
    const techKeywords: Array<[RegExp, string]> = [
      [/\baws\b|amazon web services/, "AWS"],
      [/\bazure\b/, "Microsoft Azure"],
      [/\bgcp\b|google cloud/, "Google Cloud"],
      [/\bcisco\b/, "Cisco"],
      [/\bkubernetes\b|\bk8s\b/, "Kubernetes"],
      [/\bsalesforce\b/, "Salesforce"],
      [/\bhubspot\b/, "HubSpot"],
      [/\bsap\b/, "SAP"],
      [/\bsnowflake\b/, "Snowflake"],
      [/\bservicenow\b/, "ServiceNow"],
      [/\bfortinet\b/, "Fortinet"],
      [/\bpalo alto\b/, "Palo Alto Networks"],
    ];
    for (const [re, label] of techKeywords) {
      if (re.test(lower)) technologies.push(label);
    }
  }

  return {
    products,
    industries,
    countries,
    sizeBands,
    technologies,
  };
}

export async function previewMarket(input: {
  tenantId: string;
  workspaceId: string;
  userId: string;
  website?: string | null;
  offerText?: string | null;
  filters?: Partial<MarketCriteria>;
}) {
  const website = normalizeWebsite(input.website ?? null);
  const offerText = (input.offerText ?? "").trim() || (website ? `Offer from ${website}` : "");
  if (!offerText) {
    throw unprocessable("Provide either a website URL or an offer description.");
  }

  const ai = await suggestCriteriaWithExa(offerText, website);
  const criteria: MarketCriteria = {
    offer: offerText,
    website,
    products: input.filters?.products?.length ? input.filters.products : ai.products ?? [],
    industries: input.filters?.industries?.length
      ? input.filters.industries
      : ai.industries?.length
        ? ai.industries
        : ["Manufacturing", "Technology"],
    countries: input.filters?.countries?.length
      ? input.filters.countries
      : ai.countries?.length
        ? ai.countries
        : ["GB"],
    sizeBands: input.filters?.sizeBands?.length
      ? input.filters.sizeBands
      : ai.sizeBands?.length
        ? ai.sizeBands
        : ["201-1000", "1000+"],
    technologies: input.filters?.technologies?.length ? input.filters.technologies : ai.technologies ?? [],
  };

  const estimatedUnits = Math.max(1, Math.min(10, criteria.countries.length + criteria.industries.length));
  const previewToken = newId();
  const expiresAt = new Date(Date.now() + 30 * 60_000);

  await getDb().insert(marketPreviews).values({
    id: previewToken,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    offerText,
    website,
    criteriaJson: criteria,
    estimatedUnits,
    createdBy: input.userId,
    expiresAt,
  });

  return {
    previewToken,
    criteria,
    estimatedUnits,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function previewCsvImport(workspaceId: string, rows: CsvImportRowInput[]): Promise<CsvPreviewResult> {
  const db = getDb();
  const existing = await db
    .select({
      id: accounts.id,
      name: accounts.name,
      domain: accounts.domain,
      country: accounts.country,
      customerStatus: accounts.customerStatus,
      archivedAt: accounts.archivedAt,
      deletedAt: accounts.deletedAt,
    })
    .from(accounts)
    .where(eq(accounts.workspaceId, workspaceId));

  const byId = new Map(existing.map((a) => [a.id, a]));
  const byDomain = new Map(existing.filter((a) => a.domain).map((a) => [a.domain!.toLowerCase(), a]));
  const byName = new Map(existing.map((a) => [a.name.trim().toLowerCase(), a]));
  const suppressed = await activeSuppressionSet(workspaceId);

  const seenIds = new Set<string>();
  const seenDomains = new Set<string>();
  const seenNames = new Set<string>();
  const additions: CsvPreviewResult["additions"] = [];
  const duplicates: CsvPreviewResult["duplicates"] = [];
  const exclusions: CsvPreviewResult["exclusions"] = [];
  const rowErrors: CsvPreviewResult["rowErrors"] = [];
  const ambiguousSubsidiaries: CsvPreviewResult["ambiguousSubsidiaries"] = [];

  rows.forEach((raw, idx) => {
    const company = (raw.company ?? "").trim();
    const rawAccountId = (raw.accountId ?? "").trim() || null;
    if (!company && !rawAccountId) {
      rowErrors.push({ row: idx + 1, company: "", message: "Missing company name" });
      return;
    }

    const dom = companyDomain(raw.domain ?? null);
    let country: string | null = null;
    if (raw.country && raw.country.trim()) {
      country = normalizeCountry(raw.country.trim());
      if (!country) {
        rowErrors.push({ row: idx + 1, company, message: `Unknown country "${raw.country}"` });
        return;
      }
    }

    if (dom && suppressed.has(dom)) {
      exclusions.push({ company, domain: dom, reason: "Suppressed domain" });
      return;
    }

    const matchedById = rawAccountId ? byId.get(rawAccountId) : undefined;
    const matchedByDomain = dom ? byDomain.get(dom) : undefined;
    const matchedByName = company ? byName.get(company.toLowerCase()) : undefined;
    const matched = matchedById ?? matchedByDomain ?? matchedByName;
    const resolvedCompany = company || matched?.name || "";

    if (!resolvedCompany) {
      rowErrors.push({ row: idx + 1, company: "", message: "Missing company name" });
      return;
    }

    if (matched && (matched.customerStatus !== "prospect" || matched.archivedAt || matched.deletedAt)) {
      exclusions.push({
        company: resolvedCompany,
        domain: dom,
        reason: matched.customerStatus !== "prospect" ? `Excluded (${matched.customerStatus})` : "Archived/deleted",
      });
      return;
    }

    if (!matchedById && !matchedByDomain && matchedByName && dom && matchedByName.domain && matchedByName.domain !== dom) {
      ambiguousSubsidiaries.push({
        company: resolvedCompany,
        domain: dom,
        country,
        reason: `Name matches "${matchedByName.name}" (${matchedByName.domain}) with a different domain`,
      });
      return;
    }

    const dedupeKey = matched?.id ?? dom ?? resolvedCompany.toLowerCase();
    if (
      (matched?.id && seenIds.has(matched.id)) ||
      (dom && seenDomains.has(dom)) ||
      (!matched?.id && !dom && seenNames.has(dedupeKey))
    ) {
      duplicates.push({ company: resolvedCompany, domain: dom, reason: "Duplicate row in upload" });
      return;
    }
    if (matched?.id) seenIds.add(matched.id);
    if (dom) seenDomains.add(dom);
    else if (!matched?.id) seenNames.add(dedupeKey);

    additions.push({
      company: resolvedCompany,
      domain: dom ?? matched?.domain ?? null,
      country: country ?? matched?.country ?? null,
      existingAccountId: matched?.id ?? null,
    });
  });

  return { additions, duplicates, exclusions, rowErrors, ambiguousSubsidiaries };
}

function evaluateFit(
  account: { industry: string | null; sizeBand: string | null },
  criteria: MarketCriteria,
): { fitIndustry: boolean; fitSize: boolean; reasons: string[] } {
  const indSet = new Set(criteria.industries.map((s) => s.toLowerCase().trim()));
  const sizeSet = new Set(criteria.sizeBands.map((s) => s.toLowerCase().trim()));

  const fitIndustry = Boolean(account.industry && indSet.has(account.industry.toLowerCase().trim()));
  const fitSize = Boolean(account.sizeBand && sizeSet.has(account.sizeBand.toLowerCase().trim()));
  const reasons: string[] = [];
  if (fitIndustry) reasons.push(`Industry matches (${account.industry})`);
  if (fitSize) reasons.push(`Size matches (${account.sizeBand})`);
  return { fitIndustry, fitSize, reasons };
}

async function discoverMarketAccountsWithExa(criteria: MarketCriteria): Promise<
  Array<{
    name: string;
    domain: string;
    country: string | null;
    industry: string | null;
    sizeBand: string | null;
    companySummary: string | null;
  }>
> {
  if (!isExaConfigured()) return [];
  const env = getEnv();
  const exa = new Exa(env.EXA_API_KEY.trim());
  const indStr = criteria.industries.slice(0, 2).join(" ");
  const countryStr = criteria.countries.slice(0, 3).join(" ");
  const query = `${indStr} companies ${countryStr} ${criteria.offer.slice(0, 80)}`.trim();

  try {
    const res = await exa.searchAndContents(query, {
      numResults: 12,
      category: "company",
      text: { maxCharacters: 400 },
    });

    const rawCompanies = (res.results ?? [])
      .map((r) => {
        const domain = companyDomain(r.url ?? null);
        const title = (r.title ?? "").split(/[|\-–—:]/)[0]?.trim() ?? "";
        const text = ((r as { text?: string }).text ?? "").replace(/\s+/g, " ").trim().slice(0, 260);
        return domain && title ? { name: title, domain, text } : null;
      })
      .filter((x): x is { name: string; domain: string; text: string } => Boolean(x));

    if (rawCompanies.length === 0) return [];

    const seen = new Set<string>();
    return rawCompanies
      .filter((c) => {
        if (seen.has(c.domain)) return false;
        seen.add(c.domain);
        return true;
      })
      .map((c) => ({
        name: c.name,
        domain: c.domain,
        country: criteria.countries[0] ?? null,
        industry: criteria.industries[0] ?? null,
        sizeBand: criteria.sizeBands[0] ?? null,
        companySummary: c.text || null,
      }));
  } catch {
    return [];
  }
}

export type MarketCreationJobData = {
  tenantId: string;
  workspaceId: string;
  userId: string;
  marketId: string;
  jobId: string;
  reviewedCriteria: MarketCriteria;
  reservedUnits: number;
  csvRows?: CsvImportRowInput[];
  approvedSubsidiaries?: CsvImportRowInput[];
};

export async function executeMarketCreation(input: MarketCreationJobData) {
  const db = getDb();
  const now = new Date();
  const { tenantId, workspaceId, marketId, jobId, reviewedCriteria, reservedUnits } = input;

  try {
    await db
      .update(researchRuns)
      .set({ status: "running", progressPct: 15, startedAt: now })
      .where(eq(researchRuns.id, jobId));

    // Resolve existing workspace accounts + CSV rows into market_accounts
    const existingWorkspaceAccounts = await db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.workspaceId, workspaceId),
          isNull(accounts.archivedAt),
          isNull(accounts.deletedAt),
        ),
      );

    const byDomain = new Map(
      existingWorkspaceAccounts.filter((a) => a.domain).map((a) => [a.domain!.toLowerCase(), a]),
    );
    const byName = new Map(existingWorkspaceAccounts.map((a) => [a.name.trim().toLowerCase(), a]));

    const candidateAccountIds = new Set<string>();
    for (const acc of existingWorkspaceAccounts) {
      const { fitIndustry, fitSize } = evaluateFit(acc, reviewedCriteria);
      if (fitIndustry || fitSize || (acc.country && reviewedCriteria.countries.includes(acc.country))) {
        candidateAccountIds.add(acc.id);
      }
    }

    const pendingSubsidiaryAccountIds = new Set<string>();
    const approvedDomainSet = new Set(
      (input.approvedSubsidiaries ?? [])
        .map((s) => companyDomain(s.domain ?? null))
        .filter((d): d is string => Boolean(d)),
    );
    const approvedNameSet = new Set(
      (input.approvedSubsidiaries ?? []).map((s) => s.company.trim().toLowerCase()),
    );

    if (input.csvRows && input.csvRows.length > 0) {
      const previewRes = await previewCsvImport(workspaceId, input.csvRows);
      for (const row of previewRes.additions) {
        let accId = row.existingAccountId;
        if (!accId) {
          accId = newId();
          const newAcc = {
            id: accId,
            tenantId,
            workspaceId,
            name: row.company,
            domain: row.domain,
            country: row.country,
            source: "import",
            customerStatus: "prospect",
            createdAt: now,
            updatedAt: now,
          };
          await db.insert(accounts).values(newAcc);
          if (row.domain) byDomain.set(row.domain, newAcc as typeof existingWorkspaceAccounts[number]);
          byName.set(row.company.toLowerCase(), newAcc as typeof existingWorkspaceAccounts[number]);
        }
        candidateAccountIds.add(accId);
      }

      // Queue unapproved ambiguous subsidiaries for manual review (§01.1)
      for (const sub of previewRes.ambiguousSubsidiaries) {
        const subDom = companyDomain(sub.domain ?? null);
        const isApproved =
          (subDom && approvedDomainSet.has(subDom)) ||
          approvedNameSet.has(sub.company.trim().toLowerCase());
        if (isApproved) continue;

        let accId = subDom ? byDomain.get(subDom)?.id : undefined;
        if (!accId) {
          accId = newId();
          const newAcc = {
            id: accId,
            tenantId,
            workspaceId,
            name: sub.company.trim(),
            domain: subDom,
            country: sub.country,
            source: "market_map",
            customerStatus: "prospect",
            createdAt: now,
            updatedAt: now,
          };
          await db.insert(accounts).values(newAcc);
          if (subDom) byDomain.set(subDom, newAcc as typeof existingWorkspaceAccounts[number]);
        }
        candidateAccountIds.add(accId);
        pendingSubsidiaryAccountIds.add(accId);
      }
    }

    if (input.approvedSubsidiaries && input.approvedSubsidiaries.length > 0) {
      for (const sub of input.approvedSubsidiaries) {
        const dom = companyDomain(sub.domain ?? null);
        const existingSub = dom ? byDomain.get(dom) : undefined;
        let accId = existingSub?.id;
        if (!accId) {
          accId = newId();
          const newAcc = {
            id: accId,
            tenantId,
            workspaceId,
            name: sub.company.trim(),
            domain: dom,
            country: sub.country ? normalizeCountry(sub.country) : null,
            source: "market_map",
            customerStatus: "prospect",
            createdAt: now,
            updatedAt: now,
          };
          await db.insert(accounts).values(newAcc);
          if (dom) byDomain.set(dom, newAcc as typeof existingWorkspaceAccounts[number]);
        }
        candidateAccountIds.add(accId);
      }
    }

    // Discover matching companies via Exa + Gemini when configured
    const discoveredCompanies = await discoverMarketAccountsWithExa(reviewedCriteria);
    for (const comp of discoveredCompanies) {
      const existingAcc = byDomain.get(comp.domain.toLowerCase()) ?? byName.get(comp.name.toLowerCase());
      if (existingAcc) {
        candidateAccountIds.add(existingAcc.id);
        continue;
      }
      const accId = newId();
      const newAcc = {
        id: accId,
        tenantId,
        workspaceId,
        name: comp.name,
        domain: comp.domain,
        country: comp.country,
        industry: comp.industry,
        sizeBand: comp.sizeBand,
        companySummary: comp.companySummary,
        source: "market_map",
        customerStatus: "prospect",
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(accounts).values(newAcc);
      byDomain.set(comp.domain.toLowerCase(), newAcc as typeof existingWorkspaceAccounts[number]);
      byName.set(comp.name.toLowerCase(), newAcc as typeof existingWorkspaceAccounts[number]);
      candidateAccountIds.add(accId);
    }

    // Re-query involved accounts and upsert unique (market_id, account_id) rows
    if (candidateAccountIds.size > 0) {
      const accRows = await db
        .select()
        .from(accounts)
        .where(inArray(accounts.id, [...candidateAccountIds]));

      for (const acc of accRows) {
        const fit = evaluateFit(acc, reviewedCriteria);
        const isPendingSub = pendingSubsidiaryAccountIds.has(acc.id);
        const status =
          acc.customerStatus !== "prospect"
            ? "excluded"
            : isPendingSub
              ? "pending_review"
              : "eligible";
        await db
          .insert(marketAccounts)
          .values({
            id: newId(),
            tenantId,
            workspaceId,
            marketId,
            accountId: acc.id,
            fitIndustry: fit.fitIndustry,
            fitSize: fit.fitSize,
            fitReasonsJson: fit.reasons,
            isAmbiguousSubsidiary: isPendingSub,
            status,
          })
          .onConflictDoNothing();
      }
    }

    const actualUnits = isExaConfigured() ? 1 : 0;
    await reconcileUsage(tenantId, reservedUnits, actualUnits);

    const completedAt = new Date();
    await db
      .update(markets)
      .set({ lastSnapshotAt: completedAt, updatedAt: completedAt })
      .where(eq(markets.id, marketId));

    await db
      .update(researchRuns)
      .set({
        status: "completed",
        progressPct: 100,
        budgetActual: actualUnits,
        resultJson: JSON.stringify({ marketId, accountsMatched: candidateAccountIds.size }),
        completedAt,
      })
      .where(eq(researchRuns.id, jobId));

    return { marketId, jobId, status: "complete" as const };
  } catch (err) {
    await refundResearchBudget(tenantId, reservedUnits);
    await db
      .update(researchRuns)
      .set({
        status: "failed",
        budgetActual: 0,
        errorMessage: err instanceof Error ? err.message : "Market discovery failed",
        completedAt: new Date(),
      })
      .where(eq(researchRuns.id, jobId))
      .catch(() => undefined);
    throw err;
  }
}

export async function createMarket(input: {
  tenantId: string;
  workspaceId: string;
  userId: string;
  previewToken: string;
  name: string;
  reviewedCriteria: MarketCriteria;
  costCeiling: number;
  csvRows?: CsvImportRowInput[];
  approvedSubsidiaries?: CsvImportRowInput[];
}) {
  if (!input.reviewedCriteria.offer.trim()) throw unprocessable("Offer is required.");
  if (!input.reviewedCriteria.countries.length) throw unprocessable("At least one geography is required.");
  if (!input.reviewedCriteria.industries.length) throw unprocessable("At least one industry is required.");
  if (!input.reviewedCriteria.sizeBands.length) throw unprocessable("At least one size band is required.");

  const db = getDb();
  const [preview] = await db
    .select()
    .from(marketPreviews)
    .where(and(eq(marketPreviews.id, input.previewToken), eq(marketPreviews.workspaceId, input.workspaceId)))
    .limit(1);

  if (!preview) throw notFound("Preview token not found.");
  if (preview.expiresAt.getTime() < Date.now()) throw unprocessable("Preview token has expired.");

  const reservedUnits = Math.min(input.costCeiling, Math.max(1, preview.estimatedUnits));
  await reserveResearchBudget(input.tenantId, reservedUnits);

  const marketId = newId();
  const jobId = newId();
  const now = new Date();

  await db.insert(markets).values({
    id: marketId,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    name: input.name.trim(),
    website: input.reviewedCriteria.website ?? preview.website ?? null,
    offerText: input.reviewedCriteria.offer.trim(),
    reviewedCriteriaJson: input.reviewedCriteria,
    filtersJson: {},
    ownerId: input.userId,
    unitCap: reservedUnits,
    lastJobId: jobId,
    lastSnapshotAt: now,
    createdAt: now,
    updatedAt: now,
  });

  await db.insert(researchRuns).values({
    id: jobId,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    status: "queued",
    query: input.reviewedCriteria.offer,
    mode: "market_discovery",
    filtersJson: JSON.stringify(input.reviewedCriteria),
    budgetReserved: reservedUnits,
    progressPct: 0,
    createdBy: input.userId,
  });

  const jobData: MarketCreationJobData = {
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    userId: input.userId,
    marketId,
    jobId,
    reviewedCriteria: input.reviewedCriteria,
    reservedUnits,
    csvRows: input.csvRows,
    approvedSubsidiaries: input.approvedSubsidiaries,
  };

  if (!process.env.VITEST) {
    try {
      const boss = await getBoss();
      await boss.send(JOB_MARKET_CREATE, jobData, { singletonKey: jobId });
      wakeWorkers();
      return { marketId, jobId, status: "queued" as const };
    } catch {
      // Fall back to inline execution if pg-boss is not running
    }
  }

  return executeMarketCreation(jobData);
}

export type MarketAccountViewRow = {
  accountId: string;
  name: string;
  domain: string | null;
  country: string | null;
  industry: string | null;
  sizeBand: string | null;
  technologies: string[];
  growthSignal: string | null;
  customerStatus: string;
  ownerUserId: string | null;
  ownerName?: string | null;
  fitIndustry: boolean;
  fitSize: boolean;
  highFit: boolean;
  fitReasons: string[];
  incumbentName: string | null;
  monitored: boolean;
  activeHypothesis: boolean;
  untouched: boolean;
  sourceFreshness: string | null;
  lastEventAt: string | null;
  membershipStatus: string;
  isAmbiguousSubsidiary?: boolean;
};

/**
 * Pure filter + regional + coverage + annual potential computation (tested in markets.test.ts).
 * Implements Spec §01.2 & §01.3:
 * - OR within a filter field, AND across fields
 * - Regional map counts reconcile with total rows + unknownCount
 * - High fit requires BOTH fitIndustry AND fitSize
 * - Annual potential = eligibleAccounts * [min, max], hidden when inputs missing
 */
export function computeMarketMapView(input: {
  allRows: MarketAccountViewRow[];
  filters: MarketFilterState;
  annualContractMin: number | null;
  annualContractMax: number | null;
  currency: string;
  snapshotTime: string;
}) {
  const f = input.filters;
  const nonTerritoryFiltered = input.allRows.filter((r) => {
    if (f.industries?.length && (!r.industry || !f.industries.includes(r.industry))) return false;
    if (f.sizeBands?.length && (!r.sizeBand || !f.sizeBands.includes(r.sizeBand))) return false;
    if (f.growthSignals?.length && (!r.growthSignal || !f.growthSignals.includes(r.growthSignal))) return false;
    if (f.technologies?.length && !r.technologies.some((t) => f.technologies!.includes(t))) return false;
    if (f.incumbents?.length && (!r.incumbentName || !f.incumbents.includes(r.incumbentName))) return false;
    if (f.customerStatuses?.length && !f.customerStatuses.includes(r.customerStatus as "prospect" | "customer" | "blocked")) {
      return false;
    }
    if (f.fit?.length) {
      const level = r.highFit ? "high" : r.fitIndustry || r.fitSize ? "partial" : "low";
      if (!f.fit.includes(level)) return false;
    }
    if (f.activity?.length) {
      const matchesActivity = f.activity.some((act) => {
        if (act === "monitored") return r.monitored;
        if (act === "untouched") return r.untouched;
        if (act === "active_hypothesis") return r.activeHypothesis;
        return false;
      });
      if (!matchesActivity) return false;
    }
    return true;
  });

  const filtered = f.territories?.length
    ? nonTerritoryFiltered.filter((r) => f.territories!.includes(r.country ?? "UNKNOWN"))
    : nonTerritoryFiltered;

  const regionMap = new Map<string, number>();
  let unknownCount = 0;
  for (const r of nonTerritoryFiltered) {
    if (r.country) {
      regionMap.set(r.country, (regionMap.get(r.country) ?? 0) + 1);
    } else {
      unknownCount++;
    }
  }

  let knownAccounts = 0;
  let highFitCount = 0;
  let monitoredCount = 0;
  let activeHypothesesCount = 0;
  let untouchedHighFitCount = 0;
  let eligibleCount = 0;

  for (const r of filtered) {
    knownAccounts++;
    if (r.highFit) {
      highFitCount++;
      if (r.untouched && r.customerStatus === "prospect") untouchedHighFitCount++;
    }
    if (r.monitored) monitoredCount++;
    if (r.activeHypothesis) activeHypothesesCount++;
    if (r.membershipStatus === "eligible" && r.customerStatus === "prospect") {
      eligibleCount++;
    }
  }

  const filterOptions = {
    growthSignals: Array.from(
      new Set(input.allRows.map((r) => r.growthSignal).filter((g): g is string => Boolean(g))),
    ).sort(),
    technologies: Array.from(
      new Set(input.allRows.flatMap((r) => r.technologies).filter((t) => Boolean(t))),
    ).sort(),
    incumbents: Array.from(
      new Set(input.allRows.map((r) => r.incumbentName).filter((inc): inc is string => Boolean(inc))),
    ).sort(),
    industries: Array.from(
      new Set(input.allRows.map((r) => r.industry).filter((ind): ind is string => Boolean(ind))),
    ).sort(),
    sizeBands: Array.from(
      new Set(input.allRows.map((r) => r.sizeBand).filter((sz): sz is string => Boolean(sz))),
    ).sort(),
  };

  const regionalTotals = Array.from(regionMap.entries())
    .map(([region, count]) => ({ region, count }))
    .sort((a, b) => b.count - a.count);

  const hasRange =
    input.annualContractMin !== null &&
    input.annualContractMax !== null &&
    input.annualContractMin >= 0 &&
    input.annualContractMax >= input.annualContractMin;

  const annualPotential = hasRange
    ? {
        eligibleAccounts: eligibleCount,
        minTotal: eligibleCount * input.annualContractMin!,
        maxTotal: eligibleCount * input.annualContractMax!,
        currency: input.currency || "GBP",
        assumptions: `Observed eligible accounts (${eligibleCount}) × ${input.currency || "GBP"} ${input.annualContractMin}–${input.annualContractMax} annual contract range`,
        asOfDate: input.snapshotTime,
      }
    : null;

  return {
    rows: filtered,
    total: filtered.length,
    regionalTotals,
    unknownCount,
    coverage: {
      observedCoverageLabel: "Observed coverage",
      knownAccounts,
      highFit: highFitCount,
      monitored: monitoredCount,
      activeHypotheses: activeHypothesesCount,
      untouchedHighFit: untouchedHighFitCount,
    },
    filterOptions,
    annualPotential,
  };
}

export async function listMarkets(workspaceId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(markets)
    .where(eq(markets.workspaceId, workspaceId))
    .orderBy(desc(markets.updatedAt));
  return { markets: rows };
}

export async function getMarketAccounts(
  workspaceId: string,
  marketId: string,
  opts: { filters?: MarketFilterState; page?: number; pageSize?: number } = {},
) {
  const db = getDb();
  const [market] = await db
    .select()
    .from(markets)
    .where(and(eq(markets.id, marketId), eq(markets.workspaceId, workspaceId)))
    .limit(1);
  if (!market) throw notFound("Market not found");

  const joined = await db
    .select({
      ma: marketAccounts,
      acc: accounts,
    })
    .from(marketAccounts)
    .innerJoin(accounts, eq(marketAccounts.accountId, accounts.id))
    .where(
      and(
        eq(marketAccounts.marketId, marketId),
        eq(marketAccounts.workspaceId, workspaceId),
        isNull(accounts.archivedAt),
        isNull(accounts.deletedAt),
      ),
    );

  const accountIds = joined.map((j) => j.acc.id);
  const ownerIds = Array.from(
    new Set(joined.map((j) => j.acc.ownerUserId).filter((id): id is string => Boolean(id))),
  );
  const [monitoredSet, oppSet, touchedSet, ownerMap] = await Promise.all([
    accountIds.length
      ? db
          .select({ recipeJson: monitors.recipeJson })
          .from(monitors)
          .where(and(eq(monitors.workspaceId, workspaceId), eq(monitors.status, "active")))
          .then((rows) => {
            const set = new Set<string>();
            for (const r of rows) {
              try {
                const parsed = JSON.parse(r.recipeJson) as { accountIds?: unknown };
                if (Array.isArray(parsed.accountIds)) {
                  for (const id of parsed.accountIds) {
                    if (typeof id === "string") set.add(id);
                  }
                }
              } catch {
                // ignore malformed recipeJson
              }
            }
            return set;
          })
      : Promise.resolve(new Set<string>()),
    accountIds.length
      ? db
          .select({ accountId: opportunities.accountId })
          .from(opportunities)
          .where(and(eq(opportunities.workspaceId, workspaceId), inArray(opportunities.accountId, accountIds)))
          .then((r) => new Set(r.map((x) => x.accountId)))
      : Promise.resolve(new Set<string>()),
    accountIds.length
      ? Promise.all([
          db
            .select({ accountId: tasks.accountId })
            .from(tasks)
            .where(and(eq(tasks.workspaceId, workspaceId), inArray(tasks.accountId, accountIds))),
          db
            .select({ accountId: activities.accountId })
            .from(activities)
            .where(and(eq(activities.workspaceId, workspaceId), inArray(activities.accountId, accountIds))),
          db
            .select({ accountId: emailMessages.accountId })
            .from(emailMessages)
            .where(
              and(
                eq(emailMessages.workspaceId, workspaceId),
                eq(emailMessages.direction, "out"),
                inArray(emailMessages.accountId, accountIds),
              ),
            ),
        ]).then(([tRows, aRows, eRows]) => {
          const set = new Set<string>();
          for (const r of tRows) if (r.accountId) set.add(r.accountId);
          for (const r of aRows) if (r.accountId) set.add(r.accountId);
          for (const r of eRows) if (r.accountId) set.add(r.accountId);
          return set;
        })
      : Promise.resolve(new Set<string>()),
    ownerIds.length
      ? db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, ownerIds))
          .then((rows) => new Map(rows.map((u) => [u.id, u.name])))
      : Promise.resolve(new Map<string, string>()),
  ]);

  const allRows: MarketAccountViewRow[] = joined.map(({ ma, acc }) => ({
    accountId: acc.id,
    name: acc.name,
    domain: acc.domain,
    country: acc.country,
    industry: acc.industry,
    sizeBand: acc.sizeBand,
    technologies: acc.technologies ?? [],
    growthSignal: acc.growthSignal,
    customerStatus: acc.customerStatus,
    ownerUserId: acc.ownerUserId,
    ownerName: acc.ownerUserId ? ownerMap.get(acc.ownerUserId) ?? null : null,
    fitIndustry: ma.fitIndustry,
    fitSize: ma.fitSize,
    highFit: ma.fitIndustry && ma.fitSize,
    fitReasons: ma.fitReasonsJson ?? [],
    incumbentName: ma.incumbentName,
    monitored: monitoredSet.has(acc.id),
    activeHypothesis: oppSet.has(acc.id),
    untouched: !touchedSet.has(acc.id),
    sourceFreshness: acc.updatedAt.toISOString(),
    lastEventAt: acc.whyNowAt?.toISOString() ?? null,
    membershipStatus: ma.status,
    isAmbiguousSubsidiary: ma.isAmbiguousSubsidiary,
  }));

  const snapshotTime = (market.lastSnapshotAt ?? market.updatedAt).toISOString();
  const activeFilters = opts.filters ?? market.filtersJson ?? {};
  const computed = computeMarketMapView({
    allRows,
    filters: activeFilters,
    annualContractMin: market.annualContractMin,
    annualContractMax: market.annualContractMax,
    currency: market.currency,
    snapshotTime,
  });

  const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 50));
  const page = Math.max(1, opts.page ?? 1);
  const pagedRows = computed.rows.slice((page - 1) * pageSize, page * pageSize);

  return {
    market: {
      id: market.id,
      name: market.name,
      offerText: market.offerText,
      website: market.website,
      reviewedCriteria: market.reviewedCriteriaJson,
      filters: activeFilters,
      annualContractMin: market.annualContractMin,
      annualContractMax: market.annualContractMax,
      currency: market.currency,
      refreshSchedule: (market.refreshSchedule as "manual" | "daily" | "weekly") ?? "manual",
      version: market.version,
      lastJobId: market.lastJobId,
    },
    rows: pagedRows,
    mapRows: computed.rows.slice(0, 200),
    total: computed.total,
    page,
    pageSize,
    regionalTotals: computed.regionalTotals,
    unknownCount: computed.unknownCount,
    coverage: computed.coverage,
    filterOptions: computed.filterOptions,
    annualPotential: computed.annualPotential,
    snapshotTime,
  };
}

export async function updateMarket(
  workspaceId: string,
  marketId: string,
  input: {
    version: number;
    name?: string;
    filters?: MarketFilterState;
    annualContractMin?: number | null;
    annualContractMax?: number | null;
    currency?: string;
    refreshSchedule?: "manual" | "daily" | "weekly";
  },
) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(markets)
    .where(and(eq(markets.id, marketId), eq(markets.workspaceId, workspaceId)))
    .limit(1);
  if (!existing) throw notFound("Market not found");
  if (existing.version !== input.version) {
    throw conflict("Market was modified by another request. Reload and retry.", {
      currentVersion: existing.version,
    });
  }

  const [updated] = await db
    .update(markets)
    .set({
      name: input.name !== undefined ? input.name.trim() : existing.name,
      filtersJson: input.filters !== undefined ? input.filters : existing.filtersJson,
      annualContractMin:
        input.annualContractMin !== undefined ? input.annualContractMin : existing.annualContractMin,
      annualContractMax:
        input.annualContractMax !== undefined ? input.annualContractMax : existing.annualContractMax,
      currency: input.currency !== undefined ? input.currency.trim() : existing.currency,
      refreshSchedule:
        input.refreshSchedule !== undefined ? input.refreshSchedule : existing.refreshSchedule,
      version: sql`${markets.version} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(markets.id, marketId), eq(markets.version, input.version)))
    .returning();

  if (!updated) throw conflict("Market version conflict.");
  return updated;
}

export async function deleteMarket(workspaceId: string, marketId: string) {
  const db = getDb();
  const [deleted] = await db
    .delete(markets)
    .where(and(eq(markets.id, marketId), eq(markets.workspaceId, workspaceId)))
    .returning({ id: markets.id });
  if (!deleted) throw notFound("Market not found");
  return { deleted: true, id: deleted.id };
}

export async function sendMarketAccountsToMonitor(input: {
  workspaceId: string;
  marketId: string;
  userId: string;
  accountIds: string[];
}) {
  const db = getDb();
  const [market] = await db
    .select()
    .from(markets)
    .where(and(eq(markets.id, input.marketId), eq(markets.workspaceId, input.workspaceId)))
    .limit(1);
  if (!market) throw notFound("Market not found");

  const rows = await db
    .select({ acc: accounts, ma: marketAccounts })
    .from(marketAccounts)
    .innerJoin(accounts, eq(marketAccounts.accountId, accounts.id))
    .where(
      and(
        eq(marketAccounts.marketId, input.marketId),
        eq(marketAccounts.workspaceId, input.workspaceId),
        inArray(accounts.id, input.accountIds),
      ),
    );

  // Exclude customers and blocked accounts from prospect actions (§01.3)
  const eligibleIds = rows
    .filter((r) => r.acc.customerStatus === "prospect" && r.ma.status === "eligible" && !r.acc.archivedAt && !r.acc.deletedAt)
    .map((r) => r.acc.id);

  if (eligibleIds.length === 0) {
    throw unprocessable("No eligible prospect accounts selected (customers and blocked accounts are excluded).");
  }

  // Promote market_map accounts into the Accounts section when sent to Monitor
  await db
    .update(accounts)
    .set({ source: "discovery", updatedAt: new Date() })
    .where(and(inArray(accounts.id, eligibleIds), eq(accounts.source, "market_map")));

  const monitor = await createMonitorFromAccounts(input.workspaceId, input.userId, {
    accountIds: eligibleIds,
    name: `${market.name} Monitor`,
  });

  return {
    monitorId: monitor.id,
    monitoredCount: eligibleIds.length,
    excludedCount: input.accountIds.length - eligibleIds.length,
  };
}

/**
 * Promotes selected Market Map accounts into Accounts and runs Exa signal research
 * directly from Market Map (creating sources + classified evidence).
 */
export async function researchMarketAccounts(input: {
  tenantId: string;
  workspaceId: string;
  marketId: string;
  userId: string;
  accountIds: string[];
}) {
  const db = getDb();
  const [market] = await db
    .select()
    .from(markets)
    .where(and(eq(markets.id, input.marketId), eq(markets.workspaceId, input.workspaceId)))
    .limit(1);
  if (!market) throw notFound("Market not found");

  const rows = await db
    .select({ acc: accounts, ma: marketAccounts })
    .from(marketAccounts)
    .innerJoin(accounts, eq(marketAccounts.accountId, accounts.id))
    .where(
      and(
        eq(marketAccounts.marketId, input.marketId),
        eq(marketAccounts.workspaceId, input.workspaceId),
        inArray(accounts.id, input.accountIds),
      ),
    );

  const eligible = rows.filter(
    (r) =>
      r.acc.customerStatus === "prospect" &&
      r.ma.status === "eligible" &&
      !r.acc.archivedAt &&
      !r.acc.deletedAt,
  );
  if (eligible.length === 0) {
    throw unprocessable("No eligible prospect accounts selected (customers and blocked accounts are excluded).");
  }

  const targetAccounts = eligible.slice(0, 10);
  const targetIds = targetAccounts.map((r) => r.acc.id);
  const reservedUnits = 1;
  await reserveResearchBudget(input.tenantId, reservedUnits);

  const jobId = newId();
  const now = new Date();
  await db.insert(researchRuns).values({
    id: jobId,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    status: "running",
    query: `market_research:${market.name}`,
    mode: "account",
    budgetReserved: reservedUnits,
    progressPct: 10,
    createdBy: input.userId,
    startedAt: now,
  });

  try {
    // Promote market_map accounts into Accounts
    await db
      .update(accounts)
      .set({ source: "discovery", researchState: "researching", updatedAt: now })
      .where(and(inArray(accounts.id, targetIds)));

    let evidenceCreated = 0;
    if (isExaConfigured()) {
      const exa = new Exa(getEnv().EXA_API_KEY.trim());
      const since = new Date(Date.now() - 90 * 86_400_000).toISOString();

      for (const { acc } of targetAccounts) {
        try {
          const query = `"${acc.name}" ${acc.domain ?? ""} expansion OR facility OR hiring OR network OR contract`.trim();
          const res = await exa.searchAndContents(query, {
            numResults: 4,
            startPublishedDate: since,
            text: { maxCharacters: 600 },
          });

          const items = (res.results ?? [])
            .map((r) => {
              const url = (r.url ?? "").trim();
              const title = (r.title ?? "").trim();
              const excerpt = ((r as { text?: string }).text ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
              if (!url || !title) return null;
              let publisher = "Web";
              try {
                publisher = new URL(url).hostname.replace(/^www\./i, "");
              } catch {
                // fallback
              }
              return {
                canonicalUrl: url,
                publisher,
                title,
                excerpt: excerpt || title,
                eventDate: (r as { publishedDate?: string }).publishedDate ?? null,
                country: acc.country ?? null,
                matchRationale: `Market Map signal research for ${acc.name}`,
                signalKind: "web_signal",
              };
            })
            .filter((x): x is NonNullable<typeof x> => Boolean(x));

          if (items.length > 0) {
            const persisted = await persistNormalizedEvidence({
              tenantId: input.tenantId,
              workspaceId: input.workspaceId,
              accountId: acc.id,
              researchRunId: jobId,
              items,
            });
            evidenceCreated += persisted.created;
          }
        } catch {
          // continue other selected accounts
        }
      }
    }

    await db
      .update(accounts)
      .set({ researchState: "researched", updatedAt: new Date() })
      .where(inArray(accounts.id, targetIds));

    await reconcileUsage(input.tenantId, reservedUnits, 1);
    await db
      .update(researchRuns)
      .set({
        status: "completed",
        progressPct: 100,
        budgetActual: 1,
        resultJson: JSON.stringify({ researchedCount: targetAccounts.length, evidenceCreated }),
        completedAt: new Date(),
      })
      .where(eq(researchRuns.id, jobId));

    return {
      jobId,
      researchedCount: targetAccounts.length,
      evidenceCreated,
      excludedCount: input.accountIds.length - eligible.length,
    };
  } catch (err) {
    await refundResearchBudget(input.tenantId, reservedUnits);
    await db
      .update(researchRuns)
      .set({
        status: "failed",
        budgetActual: 0,
        errorMessage: err instanceof Error ? err.message : "Research failed",
        completedAt: new Date(),
      })
      .where(eq(researchRuns.id, jobId))
      .catch(() => undefined);
    throw err;
  }
}

/**
 * Resolves a queued ambiguous subsidiary in a Market Map (`pending_review` -> `eligible` or `excluded`).
 */
export async function resolveMarketSubsidiary(input: {
  workspaceId: string;
  marketId: string;
  accountId: string;
  decision: "approve" | "reject";
}) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(marketAccounts)
    .where(
      and(
        eq(marketAccounts.workspaceId, input.workspaceId),
        eq(marketAccounts.marketId, input.marketId),
        eq(marketAccounts.accountId, input.accountId),
      ),
    )
    .limit(1);

  if (!existing) throw notFound("Market account membership not found");

  const nextStatus = input.decision === "approve" ? "eligible" : "excluded";
  await db
    .update(marketAccounts)
    .set({
      status: nextStatus,
      isAmbiguousSubsidiary: false,
    })
    .where(eq(marketAccounts.id, existing.id));

  return {
    marketId: input.marketId,
    accountId: input.accountId,
    status: nextStatus,
  };
}

/**
 * Refreshes markets configured with `refreshSchedule` ("daily" | "weekly") against current workspace accounts.
 */
export async function runScheduledMarketRefreshes(now = new Date()): Promise<{ marketsRefreshed: number }> {
  const db = getDb();
  const allMarkets = await db
    .select()
    .from(markets)
    .where(inArray(markets.refreshSchedule, ["daily", "weekly"]));

  let marketsRefreshed = 0;
  for (const market of allMarkets) {
    const lastMs = market.lastSnapshotAt?.getTime() ?? 0;
    const minAgeMs = market.refreshSchedule === "daily" ? 23 * 3600_000 : 6.9 * 86_400_000;
    if (lastMs && now.getTime() - lastMs < minAgeMs) continue;

    const wsAccounts = await db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.workspaceId, market.workspaceId),
          isNull(accounts.archivedAt),
          isNull(accounts.deletedAt),
        ),
      );

    for (const acc of wsAccounts) {
      const fit = evaluateFit(acc, market.reviewedCriteriaJson);
      if (fit.fitIndustry || fit.fitSize || (acc.country && market.reviewedCriteriaJson.countries.includes(acc.country))) {
        const status = acc.customerStatus !== "prospect" ? "excluded" : "eligible";
        await db
          .insert(marketAccounts)
          .values({
            id: newId(),
            tenantId: market.tenantId,
            workspaceId: market.workspaceId,
            marketId: market.id,
            accountId: acc.id,
            fitIndustry: fit.fitIndustry,
            fitSize: fit.fitSize,
            fitReasonsJson: fit.reasons,
            status,
          })
          .onConflictDoNothing();
      }
    }

    await db
      .update(markets)
      .set({ lastSnapshotAt: now, updatedAt: now })
      .where(eq(markets.id, market.id));
    marketsRefreshed++;
  }

  return { marketsRefreshed };
}
