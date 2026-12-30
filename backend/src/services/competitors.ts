import { and, asc, desc, eq, inArray, lte, ne } from "drizzle-orm";
import { Exa } from "exa-js";
import { getEnv } from "../config/env.js";
import { getDb } from "../db/client.js";
import {
  accounts,
  competitorAliases,
  competitors,
  marketAccounts,
  markets,
  opportunityPlans,
  predictiveOpportunities,
  supplierRecords,
  supplierReminders,
  workspaces,
  type SupplierDateConfidence,
  type SupplierDateType,
  type SupplierEvidenceType,
  type SupplierStatus,
} from "../db/schema/index.js";
import { conflict, notFound, unprocessable } from "../utils/errors.js";
import { newId } from "../utils/ids.js";

export const supplierMentionKinds = [
  "customer_reference",
  "comparison",
  "reseller",
  "news",
  "ambiguous_review",
] as const;
export type SupplierMentionKind = (typeof supplierMentionKinds)[number];

export function normalizeAlias(alias: string): string {
  return alias.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * §05.2: Only verified dates on active (non-historical, non-rejected) records can schedule reminders.
 * Estimated, disputed, and unknown dates NEVER trigger reminders.
 */
export function canTriggerReminder(input: {
  status: SupplierStatus;
  dateConfidence: SupplierDateConfidence;
  effectiveDate: Date | null;
}): boolean {
  if (input.status === "historical_use" || input.status === "rejected") return false;
  if (input.dateConfidence !== "verified") return false;
  return input.effectiveDate !== null && !Number.isNaN(input.effectiveDate.getTime());
}

/**
 * §05.2: Verified end date 75 days away appears in 90-day view (and 180/365-day views).
 */
export function isWithinWindow(effectiveDate: Date | null, windowDays: number, now = new Date()): boolean {
  if (!effectiveDate || Number.isNaN(effectiveDate.getTime())) return false;
  const diffDays = (effectiveDate.getTime() - now.getTime()) / 86_400_000;
  return diffDays >= -7 && diffDays <= windowDays;
}

/**
 * §05.1 & §05.2: A single competitor mention or skill vacancy alone cannot infer a replacement project.
 * Requires corroboration (>= 2 distinct evidence types or explicit replacement_notice + corroborating source).
 */
export function shouldInferReplacementOpportunity(
  records: Array<{ status: SupplierStatus; evidenceType: SupplierEvidenceType; sourceUrl: string | null }>,
): boolean {
  const active = records.filter((r) => r.status !== "rejected" && r.status !== "historical_use");
  if (active.length < 2) return false;
  const distinctTypes = new Set(active.map((r) => r.evidenceType));
  const distinctSources = new Set(active.map((r) => r.sourceUrl || r.evidenceType));
  return distinctTypes.size >= 2 && distinctSources.size >= 2;
}

export type SupplierAccountGroup<T extends { accountId: string; competitorId: string; updatedAt: Date }> = {
  accountId: string;
  competitorId: string;
  primary: T;
  evidence: T[];
};

/**
 * §05.2: Two aliases matching one contract/account yield 1 distinct account row per competitor.
 */
export function dedupeSupplierEventsByAccount<
  T extends { accountId: string; competitorId: string; updatedAt: Date },
>(records: T[]): SupplierAccountGroup<T>[] {
  const map = new Map<string, SupplierAccountGroup<T>>();
  for (const r of records) {
    const key = `${r.competitorId}::${r.accountId}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { accountId: r.accountId, competitorId: r.competitorId, primary: r, evidence: [r] });
    } else {
      existing.evidence.push(r);
      if (r.updatedAt.getTime() > existing.primary.updatedAt.getTime()) {
        existing.primary = r;
      }
    }
  }
  return Array.from(map.values());
}

export async function listCompetitors(workspaceId: string) {
  const db = getDb();
  const [compRows, aliasRows] = await Promise.all([
    db
      .select()
      .from(competitors)
      .where(eq(competitors.workspaceId, workspaceId))
      .orderBy(asc(competitors.name)),
    db
      .select()
      .from(competitorAliases)
      .where(eq(competitorAliases.workspaceId, workspaceId))
      .orderBy(asc(competitorAliases.alias)),
  ]);

  const aliasesByComp = new Map<string, string[]>();
  for (const a of aliasRows) {
    const list = aliasesByComp.get(a.competitorId) ?? [];
    list.push(a.alias);
    aliasesByComp.set(a.competitorId, list);
  }

  return {
    competitors: compRows.map((c) => ({
      id: c.id,
      name: c.name,
      products: c.productsJson,
      relatedOffers: c.relatedOffersJson,
      aliases: aliasesByComp.get(c.id) ?? [],
      createdAt: c.createdAt.toISOString(),
    })),
  };
}

export async function createCompetitor(
  workspaceId: string,
  input: { name: string; aliases?: string[]; products?: string[]; relatedOffers?: string[] },
  actorId: string,
) {
  const db = getDb();
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!ws) throw notFound("Workspace not found");

  const name = input.name.trim();
  if (!name) throw unprocessable("Competitor name is required.");

  const compId = newId("cmp");
  const now = new Date();
  await db.insert(competitors).values({
    id: compId,
    tenantId: ws.tenantId,
    workspaceId,
    name,
    productsJson: (input.products ?? []).map((p) => p.trim()).filter(Boolean),
    relatedOffersJson: (input.relatedOffers ?? []).map((o) => o.trim()).filter(Boolean),
    createdBy: actorId,
    createdAt: now,
    updatedAt: now,
  });

  const aliases = Array.from(new Set([name, ...(input.aliases ?? [])].map((a) => a.trim()).filter(Boolean)));
  for (const alias of aliases) {
    const norm = normalizeAlias(alias);
    await db
      .insert(competitorAliases)
      .values({
        id: newId("cal"),
        workspaceId,
        competitorId: compId,
        alias,
        normalizedAlias: norm,
        createdAt: now,
      })
      .onConflictDoNothing();
  }

  return listCompetitors(workspaceId);
}

export async function updateCompetitor(
  workspaceId: string,
  competitorId: string,
  input: { name?: string; addAlias?: string; products?: string[]; relatedOffers?: string[] },
) {
  const db = getDb();
  const [comp] = await db
    .select()
    .from(competitors)
    .where(and(eq(competitors.id, competitorId), eq(competitors.workspaceId, workspaceId)))
    .limit(1);
  if (!comp) throw notFound("Competitor not found");

  const now = new Date();
  await db
    .update(competitors)
    .set({
      ...(input.name?.trim() ? { name: input.name.trim() } : {}),
      ...(input.products ? { productsJson: input.products.map((p) => p.trim()).filter(Boolean) } : {}),
      ...(input.relatedOffers ? { relatedOffersJson: input.relatedOffers.map((o) => o.trim()).filter(Boolean) } : {}),
      updatedAt: now,
    })
    .where(eq(competitors.id, comp.id));

  if (input.addAlias?.trim()) {
    const alias = input.addAlias.trim();
    const norm = normalizeAlias(alias);
    const [existing] = await db
      .select()
      .from(competitorAliases)
      .where(and(eq(competitorAliases.workspaceId, workspaceId), eq(competitorAliases.normalizedAlias, norm)))
      .limit(1);
    if (existing && existing.competitorId !== comp.id) {
      throw conflict(`Alias "${alias}" is already assigned to another competitor.`);
    }
    if (!existing) {
      await db.insert(competitorAliases).values({
        id: newId("cal"),
        workspaceId,
        competitorId: comp.id,
        alias,
        normalizedAlias: norm,
        createdAt: now,
      });
    }
  }

  return listCompetitors(workspaceId);
}

async function syncRemindersForRecord(input: {
  workspaceId: string;
  recordId: string;
  recordVersion: number;
  accountId: string;
  competitorId: string;
  status: SupplierStatus;
  dateType: SupplierDateType;
  dateConfidence: SupplierDateConfidence;
  effectiveDate: Date | null;
}) {
  const db = getDb();
  const now = new Date();

  // Always cancel prior scheduled reminders for this record before re-evaluating
  await db
    .update(supplierReminders)
    .set({ status: "cancelled", updatedAt: now })
    .where(
      and(
        eq(supplierReminders.supplierRecordId, input.recordId),
        eq(supplierReminders.status, "scheduled"),
      ),
    );

  if (!canTriggerReminder({ status: input.status, dateConfidence: input.dateConfidence, effectiveDate: input.effectiveDate })) {
    return;
  }

  const leadWindows = [90, 30];
  for (const leadDays of leadWindows) {
    const remindAt = new Date(input.effectiveDate!.getTime() - leadDays * 86_400_000);
    if (remindAt.getTime() < now.getTime() - 86_400_000) continue;
    const dateIso = input.effectiveDate!.toISOString().slice(0, 10);
    const idemKey = `${input.recordId}:v${input.recordVersion}:${input.dateType}:${dateIso}:${leadDays}d`;

    await db
      .insert(supplierReminders)
      .values({
        id: newId("srm"),
        workspaceId: input.workspaceId,
        supplierRecordId: input.recordId,
        recordVersion: input.recordVersion,
        accountId: input.accountId,
        competitorId: input.competitorId,
        eventType: input.dateType,
        leadDays,
        remindAt,
        status: "scheduled",
        idempotencyKey: idemKey,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }
}

export async function listSupplierEvents(
  workspaceId: string,
  filters: {
    competitorId?: string;
    product?: string;
    geography?: string;
    ownerId?: string;
    status?: SupplierStatus;
    dateConfidence?: SupplierDateConfidence;
    windowDays?: number;
  } = {},
) {
  const db = getDb();
  const [compData, rawRecords, accRows, oppRows, remRows, marketRows] = await Promise.all([
    listCompetitors(workspaceId),
    db
      .select()
      .from(supplierRecords)
      .where(eq(supplierRecords.workspaceId, workspaceId))
      .orderBy(desc(supplierRecords.updatedAt)),
    db.select().from(accounts).where(eq(accounts.workspaceId, workspaceId)).orderBy(asc(accounts.name)),
    db
      .select()
      .from(predictiveOpportunities)
      .where(eq(predictiveOpportunities.workspaceId, workspaceId)),
    db
      .select()
      .from(supplierReminders)
      .where(
        and(
          eq(supplierReminders.workspaceId, workspaceId),
          inArray(supplierReminders.status, ["scheduled", "sent"]),
        ),
      ),
    db.select().from(markets).where(eq(markets.workspaceId, workspaceId)).orderBy(desc(markets.updatedAt)),
  ]);

  const compById = new Map(compData.competitors.map((c) => [c.id, c]));
  const accById = new Map(accRows.map((a) => [a.id, a]));
  const oppsByAcc = new Map<string, Array<{ id: string; stage: string; score: number }>>();
  for (const o of oppRows) {
    const list = oppsByAcc.get(o.accountId) ?? [];
    list.push({ id: o.id, stage: o.stage, score: o.score });
    oppsByAcc.set(o.accountId, list);
  }
  const remsByRecord = new Map<string, Array<{ id: string; leadDays: number; remindAt: string }>>();
  const deliveredReminders: Array<{
    id: string;
    supplierRecordId: string;
    accountId: string;
    accountName: string;
    competitorId: string;
    competitorName: string;
    eventType: string;
    leadDays: number;
    remindAt: string;
  }> = [];
  for (const r of remRows) {
    if (r.status === "sent") {
      deliveredReminders.push({
        id: r.id,
        supplierRecordId: r.supplierRecordId,
        accountId: r.accountId,
        accountName: accById.get(r.accountId)?.name ?? "Unknown account",
        competitorId: r.competitorId,
        competitorName: compById.get(r.competitorId)?.name ?? "Unknown competitor",
        eventType: r.eventType,
        leadDays: r.leadDays,
        remindAt: r.remindAt.toISOString(),
      });
      continue;
    }
    const list = remsByRecord.get(r.supplierRecordId) ?? [];
    list.push({ id: r.id, leadDays: r.leadDays, remindAt: r.remindAt.toISOString() });
    remsByRecord.set(r.supplierRecordId, list);
  }

  const now = new Date();
  const matching = rawRecords.filter((r) => {
    if (filters.competitorId && r.competitorId !== filters.competitorId) return false;
    if (filters.product && (r.product ?? "").toLowerCase() !== filters.product.toLowerCase()) return false;
    if (filters.status && r.status !== filters.status) return false;
    if (filters.dateConfidence && r.dateConfidence !== filters.dateConfidence) return false;

    const acc = accById.get(r.accountId);
    if (filters.geography && (acc?.country ?? "").toUpperCase() !== filters.geography.toUpperCase()) return false;
    if (filters.ownerId && acc?.ownerUserId !== filters.ownerId) return false;
    if (filters.windowDays && !isWithinWindow(r.effectiveDate, filters.windowDays, now)) return false;

    return true;
  });

  const grouped = dedupeSupplierEventsByAccount(matching);

  const events = grouped.map((g) => {
    const acc = accById.get(g.accountId);
    const comp = compById.get(g.competitorId);
    const p = g.primary;
    return {
      id: p.id,
      competitorId: g.competitorId,
      competitorName: comp?.name ?? "Unknown competitor",
      accountId: g.accountId,
      accountName: acc?.name ?? "Unknown account",
      accountDomain: acc?.domain ?? null,
      geography: acc?.country ?? null,
      ownerUserId: acc?.ownerUserId ?? null,
      product: p.product,
      status: p.status,
      evidenceType: p.evidenceType,
      dateType: p.dateType,
      effectiveDate: p.effectiveDate ? p.effectiveDate.toISOString() : null,
      dateConfidence: p.dateConfidence,
      extensionClause: p.extensionClause,
      version: p.version,
      linkedOpportunities: oppsByAcc.get(g.accountId) ?? [],
      scheduledReminders: g.evidence.flatMap((ev) => remsByRecord.get(ev.id) ?? []),
      evidence: g.evidence.map((ev) => ({
        id: ev.id,
        product: ev.product,
        status: ev.status,
        evidenceType: ev.evidenceType,
        dateType: ev.dateType,
        effectiveDate: ev.effectiveDate ? ev.effectiveDate.toISOString() : null,
        dateConfidence: ev.dateConfidence,
        extensionClause: ev.extensionClause,
        sourceUrl: ev.sourceUrl,
        sourcePublisher: ev.sourcePublisher,
        sourceExcerpt: ev.sourceExcerpt,
        mentionKind: ev.mentionKind,
        rejectionReason: ev.rejectionReason,
        version: ev.version,
        updatedAt: ev.updatedAt.toISOString(),
      })),
    };
  });

  return {
    competitors: compData.competitors,
    events,
    deliveredReminders,
    accounts: accRows.map((a) => ({ id: a.id, name: a.name, domain: a.domain, country: a.country })),
    markets: marketRows.map((m) => ({ id: m.id, name: m.name })),
  };
}

export async function createSupplierEvent(
  workspaceId: string,
  input: {
    accountId: string;
    competitorId: string;
    product?: string | null;
    status?: SupplierStatus;
    evidenceType?: SupplierEvidenceType;
    dateType?: SupplierDateType;
    effectiveDate?: string | null;
    dateConfidence?: SupplierDateConfidence;
    extensionClause?: string | null;
    sourceUrl?: string | null;
    sourcePublisher?: string | null;
    sourceExcerpt?: string | null;
    mentionKind?: string | null;
    idempotencyKey?: string | null;
  },
  actorId: string,
) {
  const db = getDb();
  const [ws, acc, comp] = await Promise.all([
    db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1).then((r) => r[0]),
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, input.accountId), eq(accounts.workspaceId, workspaceId)))
      .limit(1)
      .then((r) => r[0]),
    db
      .select()
      .from(competitors)
      .where(and(eq(competitors.id, input.competitorId), eq(competitors.workspaceId, workspaceId)))
      .limit(1)
      .then((r) => r[0]),
  ]);

  if (!ws) throw notFound("Workspace not found");
  if (!acc) throw notFound("Account not found in workspace");
  if (!comp) throw notFound("Competitor not found in workspace");

  if (input.idempotencyKey?.trim()) {
    const [existing] = await db
      .select()
      .from(supplierRecords)
      .where(
        and(
          eq(supplierRecords.workspaceId, workspaceId),
          eq(supplierRecords.idempotencyKey, input.idempotencyKey.trim()),
        ),
      )
      .limit(1);
    if (existing) {
      return listSupplierEvents(workspaceId);
    }
  }

  const parsedDate = input.effectiveDate ? new Date(input.effectiveDate) : null;
  if (parsedDate && Number.isNaN(parsedDate.getTime())) {
    throw unprocessable("Invalid effectiveDate.");
  }

  // §05.1: Migration vacancy / single mention cannot auto-confirm current use
  const evidenceType = input.evidenceType ?? "supplier_mention";
  if ((evidenceType === "migration_vacancy" || evidenceType === "supplier_mention") && input.status === "confirmed_use") {
    throw unprocessable(
      "A migration vacancy or single supplier mention alone cannot confirm current use; record as possible_use or corroborate with a contract/award.",
    );
  }
  const status: SupplierStatus =
    input.status ?? (evidenceType === "contract_award" ? "confirmed_use" : "possible_use");
  const dateType: SupplierDateType = input.dateType ?? (parsedDate ? "end_date" : "unknown");
  const dateConfidence: SupplierDateConfidence = input.dateConfidence ?? (parsedDate ? "estimated" : "unknown");

  const recId = newId("sup");
  const now = new Date();
  await db.insert(supplierRecords).values({
    id: recId,
    tenantId: ws.tenantId,
    workspaceId,
    accountId: acc.id,
    competitorId: comp.id,
    product: input.product?.trim() || null,
    status,
    evidenceType,
    dateType,
    effectiveDate: parsedDate,
    dateConfidence,
    extensionClause: input.extensionClause?.trim() || null,
    sourceUrl: input.sourceUrl?.trim() || null,
    sourcePublisher: input.sourcePublisher?.trim() || null,
    sourceExcerpt: input.sourceExcerpt?.trim() || null,
    mentionKind: input.mentionKind?.trim() || null,
    idempotencyKey: input.idempotencyKey?.trim() || null,
    version: 1,
    createdBy: actorId,
    createdAt: now,
    updatedAt: now,
  });

  await syncRemindersForRecord({
    workspaceId,
    recordId: recId,
    recordVersion: 1,
    accountId: acc.id,
    competitorId: comp.id,
    status,
    dateType,
    dateConfidence,
    effectiveDate: parsedDate,
  });

  if (!process.env.VITEST) {
    void import("./predictiveOpportunities.js")
      .then((m) =>
        m.recomputeWorkspaceOpportunities({
          tenantId: acc.tenantId,
          workspaceId,
          userId: actorId,
        }),
      )
      .catch(() => undefined);
  }

  return listSupplierEvents(workspaceId);
}

export async function updateSupplierEvent(
  workspaceId: string,
  recordId: string,
  input: {
    version?: number;
    status?: SupplierStatus;
    evidenceType?: SupplierEvidenceType;
    dateType?: SupplierDateType;
    effectiveDate?: string | null;
    dateConfidence?: SupplierDateConfidence;
    extensionClause?: string | null;
    mentionKind?: string | null;
    rejectionReason?: string | null;
    replacementNotice?: boolean;
  },
) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(supplierRecords)
    .where(and(eq(supplierRecords.id, recordId), eq(supplierRecords.workspaceId, workspaceId)))
    .limit(1);
  if (!existing) throw notFound("Supplier record not found");

  if (input.version !== undefined && input.version !== existing.version) {
    throw conflict(`Stale supplier record version (${input.version} != ${existing.version}).`);
  }

  let nextDate = existing.effectiveDate;
  if (input.effectiveDate !== undefined) {
    if (!input.effectiveDate) {
      nextDate = null;
    } else {
      const d = new Date(input.effectiveDate);
      if (Number.isNaN(d.getTime())) throw unprocessable("Invalid effectiveDate.");
      nextDate = d;
    }
  }

  const nextStatus: SupplierStatus = input.replacementNotice
    ? "historical_use"
    : input.status ?? existing.status;
  const nextEvidenceType: SupplierEvidenceType = input.replacementNotice
    ? "replacement_notice"
    : input.evidenceType ?? existing.evidenceType;

  if (
    nextStatus === "confirmed_use" &&
    (nextEvidenceType === "migration_vacancy" || nextEvidenceType === "supplier_mention")
  ) {
    const [corroboratingAward] = await db
      .select({ id: supplierRecords.id })
      .from(supplierRecords)
      .where(
        and(
          eq(supplierRecords.workspaceId, workspaceId),
          eq(supplierRecords.accountId, existing.accountId),
          eq(supplierRecords.competitorId, existing.competitorId),
          eq(supplierRecords.evidenceType, "contract_award"),
          ne(supplierRecords.status, "rejected"),
          ne(supplierRecords.status, "historical_use"),
        ),
      )
      .limit(1);
    if (!corroboratingAward) {
      throw unprocessable(
        "A migration vacancy or single supplier mention alone cannot confirm current use; corroborate with a contract/award first.",
      );
    }
  }
  const nextDateType = input.dateType ?? existing.dateType;
  const nextDateConfidence = input.dateConfidence ?? existing.dateConfidence;
  const nextVersion = existing.version + 1;
  const now = new Date();

  await db
    .update(supplierRecords)
    .set({
      status: nextStatus,
      evidenceType: nextEvidenceType,
      dateType: nextDateType,
      effectiveDate: nextDate,
      dateConfidence: nextDateConfidence,
      ...(input.extensionClause !== undefined ? { extensionClause: input.extensionClause?.trim() || null } : {}),
      ...(input.mentionKind !== undefined ? { mentionKind: input.mentionKind?.trim() || null } : {}),
      ...(input.rejectionReason !== undefined ? { rejectionReason: input.rejectionReason?.trim() || null } : {}),
      version: nextVersion,
      updatedAt: now,
    })
    .where(eq(supplierRecords.id, existing.id));

  await syncRemindersForRecord({
    workspaceId,
    recordId: existing.id,
    recordVersion: nextVersion,
    accountId: existing.accountId,
    competitorId: existing.competitorId,
    status: nextStatus,
    dateType: nextDateType,
    dateConfidence: nextDateConfidence,
    effectiveDate: nextDate,
  });

  // §05.1: Replacement notice flags affected account strategy plans
  if (input.replacementNotice || nextStatus === "historical_use") {
    const opps = await db
      .select({ id: predictiveOpportunities.id })
      .from(predictiveOpportunities)
      .where(
        and(
          eq(predictiveOpportunities.workspaceId, workspaceId),
          eq(predictiveOpportunities.accountId, existing.accountId),
        ),
      );
    const oppIds = opps.map((o) => o.id);
    if (oppIds.length > 0) {
      await db
        .update(opportunityPlans)
        .set({
          status: "stale",
          staleReasonsJson: ["Competitor replacement notice recorded"],
          updatedAt: now,
        })
        .where(inArray(opportunityPlans.opportunityId, oppIds));
    }
  }

  if (!process.env.VITEST) {
    void import("./predictiveOpportunities.js")
      .then((m) =>
        m.recomputeWorkspaceOpportunities({
          tenantId: existing.tenantId,
          workspaceId,
          userId: "system_supplier_change",
        }),
      )
      .catch(() => undefined);
  }

  return listSupplierEvents(workspaceId);
}

export async function discoverSupplierSignalsWithExa(
  workspaceId: string,
  input: { competitorId: string; accountId: string },
  actorId: string,
) {
  const db = getDb();
  const [comp, acc] = await Promise.all([
    db
      .select()
      .from(competitors)
      .where(and(eq(competitors.id, input.competitorId), eq(competitors.workspaceId, workspaceId)))
      .limit(1)
      .then((r) => r[0]),
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, input.accountId), eq(accounts.workspaceId, workspaceId)))
      .limit(1)
      .then((r) => r[0]),
  ]);

  if (!comp) throw notFound("Competitor not found");
  if (!acc) throw notFound("Account not found");

  const apiKey = (getEnv().EXA_API_KEY ?? "").trim();
  if (!apiKey) {
    throw unprocessable("EXA_API_KEY is not configured.");
  }

  const aliasRows = await db
    .select({ alias: competitorAliases.alias })
    .from(competitorAliases)
    .where(and(eq(competitorAliases.workspaceId, workspaceId), eq(competitorAliases.competitorId, comp.id)));
  const names = Array.from(new Set([comp.name, ...aliasRows.map((a) => a.alias)])).slice(0, 4);
  const compClause = names.length > 1 ? `(${names.map((n) => `"${n}"`).join(" OR ")})` : `"${comp.name}"`;

  const exa = new Exa(apiKey);
  const query = `"${acc.name}" ${compClause} contract OR vendor OR customer OR migration OR RFP`;
  const searchRes = await exa.searchAndContents(query, {
    numResults: 3,
    text: { maxCharacters: 400 },
  });

  let added = 0;
  for (const item of searchRes.results ?? []) {
    if (!item.url) continue;
    const excerptText = (item.text || "").slice(0, 350);
    const hay = `${item.title ?? ""} ${excerptText}`.toLowerCase();
    const accToken = acc.name.trim().toLowerCase().split(/\s+/)[0] ?? "";
    const hasAccMention =
      (accToken.length >= 3 && hay.includes(accToken)) ||
      (acc.domain ? hay.includes(acc.domain.toLowerCase()) : false);
    const isShortSingleWord = !comp.name.trim().includes(" ") && comp.name.trim().length <= 5;
    const hasProductMention = (comp.productsJson ?? []).some((p) => hay.includes(p.toLowerCase()));
    const isAmbiguous = !hasAccMention || (isShortSingleWord && !hasProductMention);

    const idemKey = `exa:${acc.id}:${comp.id}:${item.url.slice(0, 140)}`;
    const res = await createSupplierEvent(
      workspaceId,
      {
        accountId: acc.id,
        competitorId: comp.id,
        status: "possible_use",
        evidenceType: "supplier_mention",
        dateType: "unknown",
        dateConfidence: "unknown",
        sourceUrl: item.url,
        sourcePublisher: item.title || "Exa Web Search",
        sourceExcerpt: excerptText || null,
        mentionKind: isAmbiguous ? "ambiguous_review" : "news",
        idempotencyKey: idemKey,
      },
      actorId,
    );
    added++;
    void res;
  }

  const view = await listSupplierEvents(workspaceId);
  return { ...view, discoveredCount: added };
}

export async function addSupplierAccountToMarket(
  workspaceId: string,
  recordId: string,
  marketId: string,
) {
  const db = getDb();
  const [rec, market] = await Promise.all([
    db
      .select()
      .from(supplierRecords)
      .where(and(eq(supplierRecords.id, recordId), eq(supplierRecords.workspaceId, workspaceId)))
      .limit(1)
      .then((r) => r[0]),
    db
      .select()
      .from(markets)
      .where(and(eq(markets.id, marketId), eq(markets.workspaceId, workspaceId)))
      .limit(1)
      .then((r) => r[0]),
  ]);

  if (!rec) throw notFound("Supplier record not found");
  if (!market) throw notFound("Market map not found");

  const [acc] = await db.select().from(accounts).where(eq(accounts.id, rec.accountId)).limit(1);
  if (!acc) throw notFound("Account not found");

  const now = new Date();
  await db
    .insert(marketAccounts)
    .values({
      id: newId("mac"),
      tenantId: market.tenantId,
      workspaceId,
      marketId: market.id,
      accountId: acc.id,
      fitIndustry: true,
      fitSize: true,
      fitReasonsJson: ["Added from Competitor Displacement"],
      status: "eligible",
      createdAt: now,
    })
    .onConflictDoNothing();

  return { ok: true, marketId: market.id, marketName: market.name, accountName: acc.name };
}

export async function deleteCompetitor(workspaceId: string, competitorId: string) {
  const db = getDb();
  const [comp] = await db
    .select()
    .from(competitors)
    .where(and(eq(competitors.id, competitorId), eq(competitors.workspaceId, workspaceId)))
    .limit(1);
  if (!comp) throw notFound("Competitor not found");

  await db
    .delete(competitors)
    .where(and(eq(competitors.id, competitorId), eq(competitors.workspaceId, workspaceId)));

  return listSupplierEvents(workspaceId);
}

export async function deleteSupplierEvent(workspaceId: string, recordId: string) {
  const db = getDb();
  const [rec] = await db
    .select()
    .from(supplierRecords)
    .where(and(eq(supplierRecords.id, recordId), eq(supplierRecords.workspaceId, workspaceId)))
    .limit(1);
  if (!rec) throw notFound("Supplier record not found");

  await db
    .delete(supplierRecords)
    .where(and(eq(supplierRecords.id, recordId), eq(supplierRecords.workspaceId, workspaceId)));

  return listSupplierEvents(workspaceId);
}

export async function deleteSupplierAccountGroup(
  workspaceId: string,
  competitorId: string,
  accountId: string,
) {
  const db = getDb();
  await db
    .delete(supplierRecords)
    .where(
      and(
        eq(supplierRecords.workspaceId, workspaceId),
        eq(supplierRecords.competitorId, competitorId),
        eq(supplierRecords.accountId, accountId),
      ),
    );

  return listSupplierEvents(workspaceId);
}

/**
 * §05.2: Delivers due in-app reminders after rechecking record eligibility & version.
 */
export async function deliverDueSupplierReminders(
  now = new Date(),
  opts?: { workspaceId?: string; force?: boolean },
) {
  const db = getDb();
  const due = await db
    .select()
    .from(supplierReminders)
    .where(
      opts?.workspaceId
        ? and(
            eq(supplierReminders.status, "scheduled"),
            lte(supplierReminders.remindAt, now),
            eq(supplierReminders.workspaceId, opts.workspaceId),
          )
        : and(eq(supplierReminders.status, "scheduled"), lte(supplierReminders.remindAt, now)),
    );

  const autoEnabledByWs = new Map<string, boolean>();
  if (!opts?.force && due.length > 0) {
    const wsIds = [...new Set(due.map((d) => d.workspaceId))];
    const wsRows = await db
      .select({ id: workspaces.id, gates: workspaces.acceptanceGatesJson })
      .from(workspaces)
      .where(inArray(workspaces.id, wsIds));
    for (const w of wsRows) {
      let enabled = true;
      try {
        const cfg = w.gates ? (JSON.parse(w.gates) as Record<string, unknown>) : {};
        if (cfg.supplierAutoReminders === false) enabled = false;
      } catch {
        enabled = true;
      }
      autoEnabledByWs.set(w.id, enabled);
    }
  }

  let sent = 0;
  let cancelled = 0;
  for (const rem of due) {
    if (!opts?.force && autoEnabledByWs.get(rem.workspaceId) === false) continue;
    const [rec] = await db
      .select()
      .from(supplierRecords)
      .where(eq(supplierRecords.id, rem.supplierRecordId))
      .limit(1);

    const stillEligible =
      Boolean(rec) &&
      rec!.version === rem.recordVersion &&
      canTriggerReminder({
        status: rec!.status,
        dateConfidence: rec!.dateConfidence,
        effectiveDate: rec!.effectiveDate,
      });

    if (!stillEligible) {
      await db
        .update(supplierReminders)
        .set({ status: "cancelled" })
        .where(eq(supplierReminders.id, rem.id));
      cancelled++;
      continue;
    }

    await db
      .update(supplierReminders)
      .set({ status: "sent", updatedAt: now })
      .where(eq(supplierReminders.id, rem.id));
    sent++;
  }

  return { checked: due.length, sent, cancelled };
}

export async function acknowledgeSupplierReminder(workspaceId: string, reminderId: string) {
  const db = getDb();
  const [rem] = await db
    .select()
    .from(supplierReminders)
    .where(and(eq(supplierReminders.id, reminderId), eq(supplierReminders.workspaceId, workspaceId)))
    .limit(1);
  if (!rem) throw notFound("Reminder not found");

  await db
    .update(supplierReminders)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(eq(supplierReminders.id, rem.id));

  return { ok: true, id: rem.id };
}
