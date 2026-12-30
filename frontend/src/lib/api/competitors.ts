import { api } from "./client";

export type SupplierStatus = "confirmed_use" | "possible_use" | "historical_use" | "rejected";
export type SupplierEvidenceType =
  | "contract_award"
  | "migration_vacancy"
  | "supplier_mention"
  | "replacement_notice";
export type SupplierDateType = "end_date" | "confirmed_renewal" | "unknown";
export type SupplierDateConfidence = "verified" | "estimated" | "disputed" | "unknown";
export type SupplierMentionKind =
  | "customer_reference"
  | "comparison"
  | "reseller"
  | "news"
  | "ambiguous_review";

export type CompetitorItem = {
  id: string;
  name: string;
  products: string[];
  relatedOffers: string[];
  aliases: string[];
  createdAt: string;
};

export type SupplierEvidenceItem = {
  id: string;
  product: string | null;
  status: SupplierStatus;
  evidenceType: SupplierEvidenceType;
  dateType: SupplierDateType;
  effectiveDate: string | null;
  dateConfidence: SupplierDateConfidence;
  extensionClause: string | null;
  sourceUrl: string | null;
  sourcePublisher: string | null;
  sourceExcerpt: string | null;
  mentionKind: string | null;
  rejectionReason: string | null;
  version: number;
  updatedAt: string;
};

export type SupplierEventRow = {
  id: string;
  competitorId: string;
  competitorName: string;
  accountId: string;
  accountName: string;
  accountDomain: string | null;
  geography: string | null;
  ownerUserId: string | null;
  product: string | null;
  status: SupplierStatus;
  evidenceType: SupplierEvidenceType;
  dateType: SupplierDateType;
  effectiveDate: string | null;
  dateConfidence: SupplierDateConfidence;
  extensionClause: string | null;
  version: number;
  linkedOpportunities: Array<{ id: string; stage: string; score: number }>;
  scheduledReminders: Array<{ id: string; leadDays: number; remindAt: string }>;
  evidence: SupplierEvidenceItem[];
};

export type DeliveredSupplierReminder = {
  id: string;
  supplierRecordId: string;
  accountId: string;
  accountName: string;
  competitorId: string;
  competitorName: string;
  eventType: string;
  leadDays: number;
  remindAt: string;
};

export type SupplierEventsResponse = {
  competitors: CompetitorItem[];
  events: SupplierEventRow[];
  deliveredReminders?: DeliveredSupplierReminder[];
  accounts: Array<{ id: string; name: string; domain: string | null; country: string | null }>;
  markets: Array<{ id: string; name: string }>;
  discoveredCount?: number;
};

export function listCompetitors(workspaceId: string) {
  return api<{ competitors: CompetitorItem[] }>(
    `/v1/competitors?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}

function makeIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createCompetitor(
  workspaceId: string,
  body: { name: string; aliases?: string[]; products?: string[]; relatedOffers?: string[] },
) {
  return api<{ competitors: CompetitorItem[] }>("/v1/competitors", {
    method: "POST",
    headers: { "idempotency-key": makeIdempotencyKey("cmp_create") },
    body: JSON.stringify({ workspaceId, ...body }),
  });
}

export function updateCompetitor(
  workspaceId: string,
  competitorId: string,
  body: { name?: string; addAlias?: string; products?: string[]; relatedOffers?: string[] },
) {
  return api<{ competitors: CompetitorItem[] }>(`/v1/competitors/${encodeURIComponent(competitorId)}`, {
    method: "PATCH",
    body: JSON.stringify({ workspaceId, ...body }),
  });
}

export function listSupplierEvents(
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
  const params = new URLSearchParams({ workspaceId });
  if (filters.competitorId) params.set("competitorId", filters.competitorId);
  if (filters.product) params.set("product", filters.product);
  if (filters.geography) params.set("geography", filters.geography);
  if (filters.ownerId) params.set("ownerId", filters.ownerId);
  if (filters.status) params.set("status", filters.status);
  if (filters.dateConfidence) params.set("dateConfidence", filters.dateConfidence);
  if (filters.windowDays) params.set("windowDays", String(filters.windowDays));
  return api<SupplierEventsResponse>(`/v1/supplier-events?${params.toString()}`);
}

export function createSupplierEvent(
  workspaceId: string,
  body: {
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
    mentionKind?: SupplierMentionKind | null;
  },
) {
  return api<SupplierEventsResponse>("/v1/supplier-events", {
    method: "POST",
    headers: { "idempotency-key": makeIdempotencyKey("sup_create") },
    body: JSON.stringify({ workspaceId, ...body }),
  });
}

export function updateSupplierEvent(
  workspaceId: string,
  recordId: string,
  body: {
    version?: number;
    status?: SupplierStatus;
    evidenceType?: SupplierEvidenceType;
    dateType?: SupplierDateType;
    effectiveDate?: string | null;
    dateConfidence?: SupplierDateConfidence;
    extensionClause?: string | null;
    mentionKind?: SupplierMentionKind | null;
    rejectionReason?: string | null;
    replacementNotice?: boolean;
  },
) {
  return api<SupplierEventsResponse>(`/v1/supplier-events/${encodeURIComponent(recordId)}`, {
    method: "PATCH",
    headers: { "idempotency-key": makeIdempotencyKey("sup_patch") },
    body: JSON.stringify({ workspaceId, ...body }),
  });
}

export function acknowledgeSupplierReminder(workspaceId: string, reminderId: string) {
  return api<{ ok: true; id: string }>(
    `/v1/supplier-reminders/${encodeURIComponent(reminderId)}/acknowledge`,
    {
      method: "POST",
      body: JSON.stringify({ workspaceId }),
    },
  );
}

export function discoverSupplierSignals(workspaceId: string, competitorId: string, accountId: string) {
  return api<SupplierEventsResponse>("/v1/supplier-events/discover", {
    method: "POST",
    body: JSON.stringify({ workspaceId, competitorId, accountId }),
  });
}

export function addSupplierAccountToMarket(workspaceId: string, recordId: string, marketId: string) {
  return api<{ ok: true; marketId: string; marketName: string; accountName: string }>(
    `/v1/supplier-events/${encodeURIComponent(recordId)}/add-to-segment`,
    {
      method: "POST",
      body: JSON.stringify({ workspaceId, marketId }),
    },
  );
}

export function deleteCompetitor(workspaceId: string, competitorId: string) {
  return api<SupplierEventsResponse>(
    `/v1/competitors/${encodeURIComponent(competitorId)}?workspaceId=${encodeURIComponent(workspaceId)}`,
    { method: "DELETE" },
  );
}

export function deleteSupplierEvent(workspaceId: string, recordId: string) {
  return api<SupplierEventsResponse>(
    `/v1/supplier-events/${encodeURIComponent(recordId)}?workspaceId=${encodeURIComponent(workspaceId)}`,
    { method: "DELETE" },
  );
}

export function deleteSupplierAccountGroup(workspaceId: string, competitorId: string, accountId: string) {
  const params = new URLSearchParams({ workspaceId, competitorId, accountId });
  return api<SupplierEventsResponse>(`/v1/supplier-events?${params.toString()}`, {
    method: "DELETE",
  });
}

export function deliverSupplierReminders(workspaceId: string) {
  return api<{ checked: number; sent: number; cancelled: number }>("/v1/supplier-reminders/deliver", {
    method: "POST",
    body: JSON.stringify({ workspaceId }),
  });
}
