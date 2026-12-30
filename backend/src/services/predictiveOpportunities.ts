import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  accounts,
  competitors,
  evidence,
  markets,
  playbookVersions,
  predictiveOpportunities,
  predictiveOpportunityActivities,
  predictiveOpportunityEvidence,
  predictiveOpportunityRevisions,
  researchRuns,
  sources,
  supplierRecords,
  tasks,
  users,
  workspaces,
  type PredictiveFactorBreakdown,
  type PredictiveScoreBand,
  type PredictiveStage,
} from "../db/schema/index.js";
import { conflict, notFound, unprocessable } from "../utils/errors.js";
import { newId } from "../utils/ids.js";
import { shouldInferReplacementOpportunity } from "./competitors.js";
import { classifySourceKind } from "./evidence.js";
import { rulesOf } from "./playbooks.js";

export type EvidenceCandidate = {
  evidenceId: string;
  sourceId: string;
  originKey: string;
  publisher: string | null;
  url: string;
  title: string | null;
  excerpt: string | null;
  sourceKind: string; // buyer_published | procurement_notice | third_party
  eventType: string;
  eventDate: Date | null;
  status: string; // active | stale | revoked
  stale: number;
  revokedAt: Date | null;
  isContrary: boolean;
};

export type PlaybookRuleInput = {
  offerId: string;
  marketId?: string | null;
  playbookId: string;
  primaryEventType: string;
  supportingEventTypes: string[];
  targetIndustries: string[];
  targetSizeBands: string[];
};

export type ScoringResult =
  | {
      eligible: false;
      reason: string;
    }
  | {
      eligible: true;
      score: number;
      scoreBand: PredictiveScoreBand;
      factorBreakdown: PredictiveFactorBreakdown;
      qualifyingEvidenceIds: string[];
      contraryNotes: string[];
      latestEventAt: Date;
      originCount: number;
      rationale: string;
    };

/** UTC calendar day difference: floor(UTC_midnight(a) - UTC_midnight(b)) / 86_400_000. */
export function utcCalendarDaysBetween(later: Date, earlier: Date): number {
  const a = Date.UTC(later.getUTCFullYear(), later.getUTCMonth(), later.getUTCDate());
  const b = Date.UTC(earlier.getUTCFullYear(), earlier.getUTCMonth(), earlier.getUTCDate());
  return Math.floor((a - b) / 86_400_000);
}

/**
 * Pure Version 1 rule-based scorer (Spec §02.1, Page 3):
 * - Ignores future, undated, stale, or revoked evidence.
 * - Requires distinct events from >= 2 independent origins within 90 UTC calendar days.
 * - Syndicated reprints sharing an originKey count as 1 origin.
 * - Fit (30) + Evidence (30) + Recency (25) + Source (15) = 100.
 */
export function scorePredictiveOpportunity(input: {
  account: { industry: string | null; sizeBand: string | null };
  playbook: PlaybookRuleInput;
  candidates: EvidenceCandidate[];
  now?: Date;
  dismissedAt?: Date | null;
}): ScoringResult {
  const now = input.now ?? new Date();

  const valid = input.candidates.filter((c) => {
    if (c.status !== "active" || c.stale !== 0 || c.revokedAt !== null) return false;
    if (!c.eventDate) return false;
    if (c.eventDate.getTime() > now.getTime()) return false; // ignore future events
    if (input.dismissedAt && c.eventDate.getTime() <= input.dismissedAt.getTime()) return false;
    const ageDays = utcCalendarDaysBetween(now, c.eventDate);
    return ageDays >= 0 && ageDays <= 90;
  });

  const contraryNotes = valid
    .filter((c) => c.isContrary)
    .map((c) => c.excerpt || c.title || "Contrary evidence flagged");

  const positive = valid.filter((c) => !c.isContrary);
  if (positive.length < 2) {
    return { eligible: false, reason: "Fewer than 2 qualifying events in the last 90 days." };
  }

  // Deduplicate by independent origin (syndicated reprints share one originKey)
  const byOrigin = new Map<string, EvidenceCandidate[]>();
  for (const c of positive) {
    const list = byOrigin.get(c.originKey) ?? [];
    list.push(c);
    byOrigin.set(c.originKey, list);
  }

  if (byOrigin.size < 2) {
    return { eligible: false, reason: "Events do not come from 2 independent original sources." };
  }

  // Pick best event per origin and check primary + supporting event types across distinct origins
  const selectedPerOrigin: EvidenceCandidate[] = [];
  for (const list of byOrigin.values()) {
    list.sort((a, b) => b.eventDate!.getTime() - a.eventDate!.getTime());
    selectedPerOrigin.push(list[0]!);
  }

  const primaryType = input.playbook.primaryEventType.toLowerCase();
  const supportingSet = new Set(input.playbook.supportingEventTypes.map((s) => s.toLowerCase()));

  const hasPrimary = selectedPerOrigin.some((c) => c.eventType.toLowerCase() === primaryType);
  const hasSupporting = selectedPerOrigin.some((c) => {
    const t = c.eventType.toLowerCase();
    if (t === primaryType) return false;
    return supportingSet.size > 0 ? supportingSet.has(t) : true;
  });
  const distinctTypes = new Set(selectedPerOrigin.map((c) => c.eventType.toLowerCase()));

  if (!hasPrimary || !hasSupporting || distinctTypes.size < 2) {
    return {
      eligible: false,
      reason: "Requires distinct primary and supporting event types from independent origins.",
    };
  }

  // 1. Fit (0-30): 15 each for industry and size match; unknown = 0
  const indMatch = Boolean(
    input.account.industry &&
      input.playbook.targetIndustries.some((i) => i.toLowerCase() === input.account.industry!.toLowerCase()),
  );
  const sizeMatch = Boolean(
    input.account.sizeBand &&
      input.playbook.targetSizeBands.some((s) => s.toLowerCase() === input.account.sizeBand!.toLowerCase()),
  );
  const fitScore = (indMatch ? 15 : 0) + (sizeMatch ? 15 : 0);

  // 2. Evidence (0-30): 20 for qualifying pair + 10 for a 3rd independent origin
  const originCount = selectedPerOrigin.length;
  const evidenceScore = originCount >= 3 ? 30 : 20;

  // 3. Recency (0-25): newest qualifying event age in UTC calendar days
  const latestEventAt = new Date(Math.max(...selectedPerOrigin.map((c) => c.eventDate!.getTime())));
  const newestAgeDays = utcCalendarDaysBetween(now, latestEventAt);
  const recencyScore = newestAgeDays <= 14 ? 25 : newestAgeDays <= 30 ? 15 : 5;

  // 4. Source (0-15): +15 once for buyer-published or official procurement notice
  const hasBuyerOrProcurement = selectedPerOrigin.some(
    (c) => c.sourceKind === "buyer_published" || c.sourceKind === "procurement_notice",
  );
  const sourceScore = hasBuyerOrProcurement ? 15 : 0;

  const score = fitScore + evidenceScore + recencyScore + sourceScore;
  const scoreBand: PredictiveScoreBand = score >= 75 ? "high" : score >= 50 ? "standard" : "low";

  return {
    eligible: true,
    score,
    scoreBand,
    factorBreakdown: {
      fit: fitScore,
      evidence: evidenceScore,
      recency: recencyScore,
      source: sourceScore,
    },
    qualifyingEvidenceIds: selectedPerOrigin.map((c) => c.evidenceId),
    contraryNotes,
    latestEventAt,
    originCount,
    rationale: `${originCount} independent sources (${[...distinctTypes].join(" + ")}); newest event ${newestAgeDays}d ago.`,
  };
}

/** Runs predictive opportunity detection for a workspace & playbook (idempotent, no duplicate projects). */
export async function runOpportunityDetection(input: {
  tenantId: string;
  workspaceId: string;
  userId: string;
  playbook?: Partial<PlaybookRuleInput>;
  now?: Date;
}) {
  const db = getDb();
  const now = input.now ?? new Date();
  const jobId = newId();

  const playbook: PlaybookRuleInput = {
    offerId: input.playbook?.offerId ?? "default",
    marketId: input.playbook?.marketId ?? null,
    playbookId: input.playbook?.playbookId ?? "infrastructure",
    primaryEventType: input.playbook?.primaryEventType ?? "new_facility",
    supportingEventTypes: Array.from(
      new Set([
        ...(input.playbook?.supportingEventTypes ?? [
          "network_recruitment",
          "expansion",
          "infra_hiring",
          "web_signal",
        ]),
        "contract_award",
        "migration_vacancy",
        "replacement_notice",
      ]),
    ),
    targetIndustries: input.playbook?.targetIndustries ?? ["Manufacturing", "Infrastructure", "Technology"],
    targetSizeBands: input.playbook?.targetSizeBands ?? ["201-1000", "1000+"],
  };

  let resolvedMarketId: string | null = playbook.marketId ?? null;
  if (!resolvedMarketId && playbook.offerId && playbook.offerId !== "default") {
    const [matchedMarket] = await db
      .select({ id: markets.id })
      .from(markets)
      .where(and(eq(markets.id, playbook.offerId), eq(markets.workspaceId, input.workspaceId)))
      .limit(1);
    if (matchedMarket) resolvedMarketId = matchedMarket.id;
  }

  await db.insert(researchRuns).values({
    id: jobId,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    status: "running",
    query: `opportunity_detection:${playbook.playbookId}`,
    mode: "opportunity_detection",
    filtersJson: JSON.stringify(playbook),
    budgetReserved: 0,
    progressPct: 10,
    createdBy: input.userId,
    startedAt: now,
  });

  const wsAccounts = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.workspaceId, input.workspaceId), isNull(accounts.archivedAt), isNull(accounts.deletedAt)));
  const accDomainById = new Map(wsAccounts.map((a) => [a.id, a.domain]));

  const evRows = await db
    .select({ ev: evidence, src: sources })
    .from(evidence)
    .innerJoin(sources, eq(evidence.sourceId, sources.id))
    .where(eq(evidence.workspaceId, input.workspaceId));

  const evByAccount = new Map<string, EvidenceCandidate[]>();
  for (const { ev, src } of evRows) {
    const list = evByAccount.get(ev.accountId) ?? [];
    const classifiedKind = classifySourceKind(src.canonicalUrl, accDomainById.get(ev.accountId));
    const effectiveSourceKind =
      src.sourceKind === "buyer_published" || src.sourceKind === "procurement_notice"
        ? src.sourceKind
        : classifiedKind;
    list.push({
      evidenceId: ev.id,
      sourceId: src.id,
      originKey: src.originId || src.contentFingerprint || src.id,
      publisher: src.publisher,
      url: src.canonicalUrl,
      title: src.title,
      excerpt: ev.excerpt,
      sourceKind: effectiveSourceKind,
      eventType: ev.eventType,
      eventDate: ev.eventDate,
      status: ev.status,
      stale: ev.stale,
      revokedAt: src.revokedAt,
      isContrary: ev.isContrary,
    });
    evByAccount.set(ev.accountId, list);
  }

  // Feature 05 -> Feature 02: feed corroborated supplier events into evidence candidates
  const supplierRows = await db
    .select({
      sr: supplierRecords,
      competitorName: competitors.name,
    })
    .from(supplierRecords)
    .innerJoin(competitors, eq(supplierRecords.competitorId, competitors.id))
    .where(eq(supplierRecords.workspaceId, input.workspaceId));

  const supplierByAccount = new Map<string, typeof supplierRows>();
  for (const row of supplierRows) {
    if (row.sr.status === "rejected" || row.sr.status === "historical_use") continue;
    const list = supplierByAccount.get(row.sr.accountId) ?? [];
    list.push(row);
    supplierByAccount.set(row.sr.accountId, list);
  }

  for (const [accountId, sRows] of supplierByAccount.entries()) {
    const existingCandidates = evByAccount.get(accountId) ?? [];
    const hasCorroboratingEvidence =
      existingCandidates.length > 0 || shouldInferReplacementOpportunity(sRows.map((r) => r.sr));
    if (!hasCorroboratingEvidence) continue;

    for (const { sr, competitorName } of sRows) {
      if (!sr.sourceUrl) continue;
      // Ensure a sources + evidence row exists so predictiveOpportunityEvidence FK is satisfied
      await db
        .insert(sources)
        .values({
          id: newId("src"),
          tenantId: input.tenantId,
          workspaceId: input.workspaceId,
          canonicalUrl: sr.sourceUrl,
          publisher: sr.sourcePublisher ?? competitorName,
          title: `${competitorName} (${sr.evidenceType.replace(/_/g, " ")})`,
          contentFingerprint: `supplier:${sr.id}`,
          originId: `supplier:${sr.sourceUrl}`,
          sourceKind: sr.evidenceType === "contract_award" ? "procurement_notice" : "third_party",
        })
        .onConflictDoNothing();

      const [srcRow] = await db
        .select()
        .from(sources)
        .where(and(eq(sources.workspaceId, input.workspaceId), eq(sources.canonicalUrl, sr.sourceUrl)))
        .limit(1);
      if (!srcRow) continue;

      const existingEv = existingCandidates.find((c) => c.sourceId === srcRow.id);
      if (existingEv) continue;

      const evId = newId("ev");
      const evDate = sr.createdAt;
      await db.insert(evidence).values({
        id: evId,
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        accountId,
        sourceId: srcRow.id,
        excerpt: sr.sourceExcerpt ?? `${competitorName} ${sr.evidenceType.replace(/_/g, " ")}`,
        eventDate: evDate,
        discoveredAt: now,
        checkedAt: now,
        eventType: sr.evidenceType,
        status: "active",
      });

      existingCandidates.push({
        evidenceId: evId,
        sourceId: srcRow.id,
        originKey: srcRow.originId || srcRow.contentFingerprint || srcRow.id,
        publisher: srcRow.publisher,
        url: srcRow.canonicalUrl,
        title: srcRow.title,
        excerpt: sr.sourceExcerpt,
        sourceKind: srcRow.sourceKind,
        eventType: sr.evidenceType,
        eventDate: evDate,
        status: "active",
        stale: 0,
        revokedAt: null,
        isContrary: false,
      });
    }
    evByAccount.set(accountId, existingCandidates);
  }

  let createdCount = 0;
  let updatedCount = 0;
  let staledCount = 0;

  for (const acc of wsAccounts) {
    if (acc.customerStatus !== "prospect") continue;
    const candidates = evByAccount.get(acc.id) ?? [];

    const [existing] = await db
      .select()
      .from(predictiveOpportunities)
      .where(
        and(
          eq(predictiveOpportunities.workspaceId, input.workspaceId),
          eq(predictiveOpportunities.accountId, acc.id),
          eq(predictiveOpportunities.offerId, playbook.offerId),
          eq(predictiveOpportunities.playbookId, playbook.playbookId),
        ),
      )
      .limit(1);

    const scored = scorePredictiveOpportunity({
      account: { industry: acc.industry, sizeBand: acc.sizeBand },
      playbook,
      candidates,
      now,
      dismissedAt: existing?.stage === "dismissed" ? existing.dismissedAt : null,
    });

    if (!scored.eligible) {
      if (existing && (existing.stage === "open" || existing.stage === "accepted")) {
        await db
          .update(predictiveOpportunities)
          .set({
            stage: "stale",
            version: sql`${predictiveOpportunities.version} + 1`,
            updatedAt: now,
          })
          .where(eq(predictiveOpportunities.id, existing.id));
        staledCount++;
      }
      continue;
    }

    const unknowns: string[] = [];
    if (!acc.industry) unknowns.push("Company industry unverified");
    if (!acc.sizeBand) unknowns.push("Company size band unverified");

    if (!existing) {
      // Avoid creating duplicate cards for the same account when another active opportunity
      // already covers the exact same set of qualifying evidence items.
      const siblingOpps = await db
        .select({ id: predictiveOpportunities.id })
        .from(predictiveOpportunities)
        .where(
          and(
            eq(predictiveOpportunities.workspaceId, input.workspaceId),
            eq(predictiveOpportunities.accountId, acc.id),
            inArray(predictiveOpportunities.stage, ["open", "accepted"]),
          ),
        );
      if (siblingOpps.length > 0) {
        const siblingEv = await db
          .select({
            oppId: predictiveOpportunityEvidence.predictiveOpportunityId,
            evidenceId: predictiveOpportunityEvidence.evidenceId,
          })
          .from(predictiveOpportunityEvidence)
          .where(
            inArray(
              predictiveOpportunityEvidence.predictiveOpportunityId,
              siblingOpps.map((o) => o.id),
            ),
          );
        const byOpp = new Map<string, string[]>();
        for (const row of siblingEv) {
          const list = byOpp.get(row.oppId) ?? [];
          list.push(row.evidenceId);
          byOpp.set(row.oppId, list);
        }
        const nextEvKey = [...scored.qualifyingEvidenceIds].sort().join("|");
        const hasDuplicateEvidence = [...byOpp.values()].some(
          (ids) => [...ids].sort().join("|") === nextEvKey,
        );
        if (hasDuplicateEvidence) continue;
      }

      const oppId = newId();
      await db.insert(predictiveOpportunities).values({
        id: oppId,
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        accountId: acc.id,
        marketId: resolvedMarketId,
        offerId: playbook.offerId,
        playbookId: playbook.playbookId,
        stage: "open",
        score: scored.score,
        scoreBand: scored.scoreBand,
        factorBreakdown: scored.factorBreakdown,
        ruleVersion: "v1",
        asOfTime: now,
        latestEventAt: scored.latestEventAt,
        rationale: scored.rationale,
        unknownsJson: unknowns,
        contraryEvidenceJson: scored.contraryNotes,
        nextStep: "Review qualifying sources and accept or request deeper research",
        ownerId: acc.ownerUserId,
        createdAt: now,
        updatedAt: now,
      });

      for (const evId of scored.qualifyingEvidenceIds) {
        await db
          .insert(predictiveOpportunityEvidence)
          .values({ id: newId(), predictiveOpportunityId: oppId, evidenceId: evId, role: "supporting" })
          .onConflictDoNothing();
      }
      await db.insert(predictiveOpportunityRevisions).values({
        id: newId(),
        predictiveOpportunityId: oppId,
        score: scored.score,
        factorBreakdown: scored.factorBreakdown,
        evidenceIds: scored.qualifyingEvidenceIds,
        ruleVersion: "v1",
      });
      createdCount++;
    } else {
      const nextStage: PredictiveStage =
        existing.stage === "dismissed" || existing.stage === "stale" ? "open" : existing.stage;
      const existingEvRows = await db
        .select({ evidenceId: predictiveOpportunityEvidence.evidenceId })
        .from(predictiveOpportunityEvidence)
        .where(eq(predictiveOpportunityEvidence.predictiveOpportunityId, existing.id));
      const existingEvSet = new Set(existingEvRows.map((r) => r.evidenceId));
      const nextEvSet = new Set(scored.qualifyingEvidenceIds);
      const evidenceChanged =
        existingEvSet.size !== nextEvSet.size || [...nextEvSet].some((id) => !existingEvSet.has(id));
      const changed =
        existing.stage !== nextStage ||
        existing.score !== scored.score ||
        JSON.stringify(existing.factorBreakdown) !== JSON.stringify(scored.factorBreakdown) ||
        evidenceChanged;

      await db
        .update(predictiveOpportunities)
        .set({
          ...(resolvedMarketId ? { marketId: resolvedMarketId } : {}),
          stage: nextStage,
          score: scored.score,
          scoreBand: scored.scoreBand,
          factorBreakdown: scored.factorBreakdown,
          asOfTime: now,
          latestEventAt: scored.latestEventAt,
          rationale: scored.rationale,
          unknownsJson: unknowns,
          contraryEvidenceJson: scored.contraryNotes,
          ...(changed ? { version: sql`${predictiveOpportunities.version} + 1` } : {}),
          updatedAt: now,
        })
        .where(eq(predictiveOpportunities.id, existing.id));

      for (const evId of scored.qualifyingEvidenceIds) {
        await db
          .insert(predictiveOpportunityEvidence)
          .values({ id: newId(), predictiveOpportunityId: existing.id, evidenceId: evId, role: "supporting" })
          .onConflictDoNothing();
      }
      if (changed) {
        await db.insert(predictiveOpportunityRevisions).values({
          id: newId(),
          predictiveOpportunityId: existing.id,
          score: scored.score,
          factorBreakdown: scored.factorBreakdown,
          evidenceIds: scored.qualifyingEvidenceIds,
          ruleVersion: "v1",
        });
        updatedCount++;
      }
    }
  }

  await db
    .update(researchRuns)
    .set({
      status: "completed",
      progressPct: 100,
      budgetActual: 0,
      resultJson: JSON.stringify({ createdCount, updatedCount, staledCount }),
      completedAt: new Date(),
    })
    .where(eq(researchRuns.id, jobId));

  return { jobId, createdCount, updatedCount, staledCount };
}

export async function listPredictiveOpportunities(
  workspaceId: string,
  filters: {
    marketId?: string;
    ownerId?: string;
    playbookId?: string;
    stage?: PredictiveStage;
    scoreBand?: PredictiveScoreBand;
  } = {},
) {
  const db = getDb();
  const conds = [eq(predictiveOpportunities.workspaceId, workspaceId)];
  if (filters.marketId) {
    conds.push(
      or(
        eq(predictiveOpportunities.marketId, filters.marketId),
        eq(predictiveOpportunities.offerId, filters.marketId),
      )!,
    );
  }
  if (filters.ownerId) conds.push(eq(predictiveOpportunities.ownerId, filters.ownerId));
  if (filters.playbookId) conds.push(eq(predictiveOpportunities.playbookId, filters.playbookId));
  if (filters.stage) conds.push(eq(predictiveOpportunities.stage, filters.stage));
  if (filters.scoreBand) conds.push(eq(predictiveOpportunities.scoreBand, filters.scoreBand));

  const rows = await db
    .select({ opp: predictiveOpportunities, acc: accounts })
    .from(predictiveOpportunities)
    .innerJoin(accounts, eq(predictiveOpportunities.accountId, accounts.id))
    .where(and(...conds))
    .orderBy(
      desc(predictiveOpportunities.score),
      desc(predictiveOpportunities.latestEventAt),
      asc(predictiveOpportunities.id),
    );

  const oppIds = rows.map((r) => r.opp.id);
  const ownerIds = Array.from(
    new Set(rows.map((r) => r.opp.ownerId).filter((id): id is string => Boolean(id))),
  );
  const evMap = new Map<
    string,
    Array<{
      evidenceId: string;
      eventType: string;
      eventDate: string | null;
      status: string;
      stale: number;
      title: string | null;
      publisher: string | null;
      url: string;
      sourceKind: string;
      originKey: string;
      excerpt: string | null;
    }>
  >();
  const revMap = new Map<
    string,
    Array<{ id: string; score: number; ruleVersion: string; computedAt: string }>
  >();
  const actMap = new Map<
    string,
    Array<{ id: string; kind: string; note: string | null; actorId: string; createdAt: string }>
  >();

  const [ownerMap] = await Promise.all([
    ownerIds.length
      ? db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, ownerIds))
          .then((uRows) => new Map(uRows.map((u) => [u.id, u.name])))
      : Promise.resolve(new Map<string, string>()),
  ]);

  if (oppIds.length > 0) {
    const [linked, revRows, actRows] = await Promise.all([
      db
        .select({ link: predictiveOpportunityEvidence, ev: evidence, src: sources })
        .from(predictiveOpportunityEvidence)
        .innerJoin(evidence, eq(predictiveOpportunityEvidence.evidenceId, evidence.id))
        .innerJoin(sources, eq(evidence.sourceId, sources.id))
        .where(inArray(predictiveOpportunityEvidence.predictiveOpportunityId, oppIds)),
      db
        .select()
        .from(predictiveOpportunityRevisions)
        .where(inArray(predictiveOpportunityRevisions.predictiveOpportunityId, oppIds))
        .orderBy(desc(predictiveOpportunityRevisions.createdAt)),
      db
        .select()
        .from(predictiveOpportunityActivities)
        .where(inArray(predictiveOpportunityActivities.predictiveOpportunityId, oppIds))
        .orderBy(desc(predictiveOpportunityActivities.createdAt)),
    ]);

    for (const { link, ev, src } of linked) {
      const list = evMap.get(link.predictiveOpportunityId) ?? [];
      list.push({
        evidenceId: ev.id,
        eventType: ev.eventType,
        eventDate: ev.eventDate?.toISOString() ?? null,
        status: ev.status,
        stale: ev.stale,
        title: src.title,
        publisher: src.publisher,
        url: src.canonicalUrl,
        sourceKind: src.sourceKind,
        originKey: src.originId || src.contentFingerprint || src.id,
        excerpt: ev.excerpt,
      });
      evMap.set(link.predictiveOpportunityId, list);
    }

    for (const rev of revRows) {
      const list = revMap.get(rev.predictiveOpportunityId) ?? [];
      list.push({
        id: rev.id,
        score: rev.score,
        ruleVersion: rev.ruleVersion,
        computedAt: rev.createdAt.toISOString(),
      });
      revMap.set(rev.predictiveOpportunityId, list);
    }

    for (const act of actRows) {
      const list = actMap.get(act.predictiveOpportunityId) ?? [];
      list.push({
        id: act.id,
        kind: act.kind,
        note: act.note,
        actorId: act.actorId,
        createdAt: act.createdAt.toISOString(),
      });
      actMap.set(act.predictiveOpportunityId, list);
    }
  }

  return {
    opportunities: rows.map(({ opp, acc }) => ({
      id: opp.id,
      accountId: acc.id,
      accountName: acc.name,
      accountDomain: acc.domain,
      accountCountry: acc.country,
      offerId: opp.offerId,
      playbookId: opp.playbookId,
      stage: opp.stage,
      score: opp.score,
      scoreBand: opp.scoreBand,
      factorBreakdown: opp.factorBreakdown,
      ruleVersion: opp.ruleVersion,
      asOfTime: opp.asOfTime.toISOString(),
      latestEventAt: opp.latestEventAt.toISOString(),
      rationale: opp.rationale,
      unknowns: opp.unknownsJson ?? [],
      contraryEvidence: opp.contraryEvidenceJson ?? [],
      nextStep: opp.nextStep,
      ownerId: opp.ownerId,
      ownerName: opp.ownerId ? ownerMap.get(opp.ownerId) ?? null : null,
      estimate:
        (opp.estimateAmount !== null || opp.buyingWindow !== null) &&
        opp.estimateBasis &&
        opp.estimateLabel
          ? {
              amount: opp.estimateAmount,
              currency: opp.estimateCurrency ?? "GBP",
              basis: opp.estimateBasis,
              label: opp.estimateLabel,
              buyingWindow: opp.buyingWindow,
            }
          : null,
      evidenceSummaries: evMap.get(opp.id) ?? [],
      revisions: revMap.get(opp.id) ?? [],
      activities: actMap.get(opp.id) ?? [],
      version: opp.version,
    })),
  };
}

export async function reviewPredictiveOpportunity(input: {
  workspaceId: string;
  opportunityId: string;
  actorId: string;
  decision: "accept" | "request_research" | "dismiss" | "reopen";
  reason?: string;
  ownerId?: string;
  version: number;
}) {
  const db = getDb();
  const [opp] = await db
    .select()
    .from(predictiveOpportunities)
    .where(
      and(
        eq(predictiveOpportunities.id, input.opportunityId),
        eq(predictiveOpportunities.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!opp) throw notFound("Predictive opportunity not found");
  if (opp.version !== input.version) {
    throw conflict("Opportunity was modified by another user. Reload and retry.");
  }

  if (input.decision === "accept") {
    if (opp.stage === "stale") {
      throw conflict("Cannot accept an opportunity with stale evidence.");
    }
    const linked = await db
      .select({ ev: evidence, src: sources })
      .from(predictiveOpportunityEvidence)
      .innerJoin(evidence, eq(predictiveOpportunityEvidence.evidenceId, evidence.id))
      .innerJoin(sources, eq(evidence.sourceId, sources.id))
      .where(eq(predictiveOpportunityEvidence.predictiveOpportunityId, opp.id));

    const hasStale = linked.some(
      ({ ev, src }) => ev.status !== "active" || ev.stale !== 0 || src.revokedAt !== null,
    );
    if (hasStale) {
      throw conflict("Cannot accept an opportunity while qualifying evidence is stale or revoked.");
    }
  }

  if (input.decision === "dismiss" && !input.reason?.trim()) {
    throw unprocessable("Dismissal reason is required.");
  }

  const now = new Date();
  const nextStage: PredictiveStage =
    input.decision === "accept"
      ? "accepted"
      : input.decision === "request_research"
        ? "research_requested"
        : input.decision === "reopen"
          ? "open"
          : "dismissed";

  const [updated] = await db
    .update(predictiveOpportunities)
    .set({
      stage: nextStage,
      ownerId: input.ownerId !== undefined ? input.ownerId : opp.ownerId,
      dismissedAt:
        input.decision === "dismiss" ? now : input.decision === "reopen" ? null : opp.dismissedAt,
      dismissReason:
        input.decision === "dismiss" ? input.reason!.trim() : input.decision === "reopen" ? null : opp.dismissReason,
      version: sql`${predictiveOpportunities.version} + 1`,
      updatedAt: now,
    })
    .where(and(eq(predictiveOpportunities.id, opp.id), eq(predictiveOpportunities.version, input.version)))
    .returning();

  if (!updated) throw conflict("Opportunity version conflict.");

  await db.insert(predictiveOpportunityActivities).values({
    id: newId(),
    workspaceId: input.workspaceId,
    predictiveOpportunityId: opp.id,
    kind: "review_decision",
    note: `${input.decision}${input.reason ? `: ${input.reason}` : ""}`,
    actorId: input.actorId,
  });

  if (input.decision === "request_research") {
    await db
      .insert(tasks)
      .values({
        id: newId(),
        tenantId: opp.tenantId,
        workspaceId: input.workspaceId,
        accountId: opp.accountId,
        type: "research",
        ownerUserId: input.ownerId ?? opp.ownerId ?? input.actorId,
        instruction:
          input.reason?.trim() ||
          `Research requested for predictive opportunity (${opp.playbookId}): verify supporting sources and unknowns.`,
        status: "open",
        idempotencyKey: `opp_research:${opp.id}:${opp.version}`,
        createdBy: input.actorId,
      })
      .onConflictDoNothing();
  }

  return updated;
}

export async function logPredictiveOpportunityActivity(input: {
  workspaceId: string;
  opportunityId: string;
  actorId: string;
  kind: "meeting" | "buyer_confirmation" | "won" | "lost";
  note?: string;
}) {
  const db = getDb();
  const [opp] = await db
    .select({ id: predictiveOpportunities.id })
    .from(predictiveOpportunities)
    .where(
      and(
        eq(predictiveOpportunities.id, input.opportunityId),
        eq(predictiveOpportunities.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!opp) throw notFound("Predictive opportunity not found");

  const [created] = await db
    .insert(predictiveOpportunityActivities)
    .values({
      id: newId(),
      workspaceId: input.workspaceId,
      predictiveOpportunityId: opp.id,
      kind: input.kind,
      note: input.note?.trim() || null,
      actorId: input.actorId,
    })
    .returning();

  return created!;
}

export async function updatePredictiveEstimate(input: {
  workspaceId: string;
  opportunityId: string;
  version: number;
  estimateAmount: number | null;
  estimateCurrency?: string;
  estimateBasis?: string | null;
  estimateLabel?: "estimate" | "confirmed" | null;
  buyingWindow?: string | null;
}) {
  const db = getDb();
  const [opp] = await db
    .select()
    .from(predictiveOpportunities)
    .where(
      and(
        eq(predictiveOpportunities.id, input.opportunityId),
        eq(predictiveOpportunities.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!opp) throw notFound("Predictive opportunity not found");
  if (opp.version !== input.version) {
    throw conflict("Opportunity was modified by another user. Reload and retry.");
  }

  const hasBuyingWindow = input.buyingWindow !== undefined && Boolean(input.buyingWindow?.trim());
  if ((input.estimateAmount !== null || hasBuyingWindow) && (!input.estimateBasis?.trim() || !input.estimateLabel)) {
    throw unprocessable("Amount and buying window require both a basis and an estimate/confirmed label.");
  }

  const hasEstimateOrWindow = input.estimateAmount !== null || hasBuyingWindow;
  const [updated] = await db
    .update(predictiveOpportunities)
    .set({
      estimateAmount: input.estimateAmount,
      estimateCurrency: input.estimateCurrency?.trim() || opp.estimateCurrency || "GBP",
      estimateBasis: hasEstimateOrWindow ? input.estimateBasis!.trim() : null,
      estimateLabel: hasEstimateOrWindow ? input.estimateLabel! : null,
      buyingWindow: input.buyingWindow !== undefined ? input.buyingWindow?.trim() || null : opp.buyingWindow,
      version: sql`${predictiveOpportunities.version} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(predictiveOpportunities.id, opp.id), eq(predictiveOpportunities.version, input.version)))
    .returning();

  if (!updated) throw conflict("Opportunity version conflict.");
  return updated;
}

export async function deletePredictiveOpportunity(workspaceId: string, opportunityId: string) {
  const db = getDb();
  const [opp] = await db
    .select({ id: predictiveOpportunities.id })
    .from(predictiveOpportunities)
    .where(and(eq(predictiveOpportunities.id, opportunityId), eq(predictiveOpportunities.workspaceId, workspaceId)))
    .limit(1);
  if (!opp) throw notFound("Opportunity not found");

  await db.delete(predictiveOpportunities).where(eq(predictiveOpportunities.id, opp.id));
  return { ok: true };
}

/**
 * Recomputes all configured playbooks/offers for a workspace (used on evidence/supplier change & daily cron).
 */
export async function recomputeWorkspaceOpportunities(input: {
  tenantId: string;
  workspaceId: string;
  userId: string;
  now?: Date;
}) {
  const db = getDb();
  const [existingOpps, wsPlaybooks, wsMarkets] = await Promise.all([
    db
      .select({ offerId: predictiveOpportunities.offerId, playbookId: predictiveOpportunities.playbookId })
      .from(predictiveOpportunities)
      .where(eq(predictiveOpportunities.workspaceId, input.workspaceId)),
    db
      .select({
        templateKey: playbookVersions.templateKey,
        rulesJson: playbookVersions.rulesJson,
      })
      .from(playbookVersions)
      .where(eq(playbookVersions.workspaceId, input.workspaceId))
      .orderBy(desc(playbookVersions.version)),
    db
      .select({
        id: markets.id,
        reviewedCriteriaJson: markets.reviewedCriteriaJson,
      })
      .from(markets)
      .where(eq(markets.workspaceId, input.workspaceId)),
  ]);

  const marketCriteriaById = new Map(
    wsMarkets.map((m) => [m.id, m.reviewedCriteriaJson]),
  );

  const seenCombos = new Map<string, Partial<PlaybookRuleInput>>();
  const seenTemplates = new Set<string>();
  const rulesByTemplateKey = new Map<string, Partial<PlaybookRuleInput>>();
  for (const pb of wsPlaybooks) {
    // Only evaluate the latest version of each playbook template.
    if (seenTemplates.has(pb.templateKey)) continue;
    seenTemplates.add(pb.templateKey);

    const rules = rulesOf(pb);
    if (rules.archived) continue;

    const templateRule: Partial<PlaybookRuleInput> = {
      ...(rules.primaryEventType ? { primaryEventType: rules.primaryEventType } : {}),
      ...(rules.supportingEventTypes?.length ? { supportingEventTypes: rules.supportingEventTypes } : {}),
      ...(rules.industries?.length ? { targetIndustries: rules.industries } : {}),
    };
    rulesByTemplateKey.set(pb.templateKey, templateRule);

    if (!rules.primaryEventType && !rules.offerId) continue;

    const offerId = rules.offerId || "default";
    const marketCriteria = offerId !== "default" ? marketCriteriaById.get(offerId) : undefined;
    const key = `${offerId}::${pb.templateKey}`;
    if (!seenCombos.has(key)) {
      seenCombos.set(key, {
        offerId,
        playbookId: pb.templateKey,
        ...templateRule,
        ...(marketCriteria?.industries?.length ? { targetIndustries: marketCriteria.industries } : {}),
        ...(marketCriteria?.sizeBands?.length ? { targetSizeBands: marketCriteria.sizeBands } : {}),
      });
    }
  }

  for (const row of existingOpps) {
    const key = `${row.offerId}::${row.playbookId}`;
    if (!seenCombos.has(key)) {
      const templateRule = rulesByTemplateKey.get(row.playbookId);
      const marketCriteria = row.offerId !== "default" ? marketCriteriaById.get(row.offerId) : undefined;
      seenCombos.set(key, {
        ...templateRule,
        ...(marketCriteria?.industries?.length ? { targetIndustries: marketCriteria.industries } : {}),
        ...(marketCriteria?.sizeBands?.length ? { targetSizeBands: marketCriteria.sizeBands } : {}),
        offerId: row.offerId,
        playbookId: row.playbookId,
      });
    }
  }

  if (seenCombos.size === 0) {
    seenCombos.set("default::infrastructure", { offerId: "default", playbookId: "infrastructure" });
  }

  const orderedCombos = [...seenCombos.values()].sort((a, b) => {
    const aDef = (a.offerId ?? "default") === "default" ? 1 : 0;
    const bDef = (b.offerId ?? "default") === "default" ? 1 : 0;
    return aDef - bDef;
  });

  for (const playbook of orderedCombos) {
    await runOpportunityDetection({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      userId: input.userId,
      playbook,
      now: input.now,
    });
  }
}

/**
 * §02.1: Daily recomputation across active workspaces with evidence or supplier signals.
 */
export async function runDailyOpportunityRecompute(now = new Date()) {
  const db = getDb();
  const activeWs = await db
    .select({
      id: workspaces.id,
      tenantId: workspaces.tenantId,
      acceptanceGatesJson: workspaces.acceptanceGatesJson,
    })
    .from(workspaces)
    .where(isNull(workspaces.deletedAt));

  let processed = 0;
  for (const ws of activeWs) {
    try {
      const cfg = ws.acceptanceGatesJson ? (JSON.parse(ws.acceptanceGatesJson) as Record<string, unknown>) : {};
      if (cfg.opportunityAutoRecompute === false) continue;
    } catch {
      // ignore invalid JSON, treat as enabled
    }
    const [hasEv] = await db
      .select({ id: evidence.id })
      .from(evidence)
      .where(eq(evidence.workspaceId, ws.id))
      .limit(1);
    const [hasOpp] = await db
      .select({ id: predictiveOpportunities.id })
      .from(predictiveOpportunities)
      .where(eq(predictiveOpportunities.workspaceId, ws.id))
      .limit(1);
    if (!hasEv && !hasOpp) continue;

    await recomputeWorkspaceOpportunities({
      tenantId: ws.tenantId,
      workspaceId: ws.id,
      userId: "system_daily_recompute",
      now,
    });
    processed++;
  }
  return { workspacesProcessed: processed };
}
