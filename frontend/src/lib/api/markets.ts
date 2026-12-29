import { api } from "./client";

export type MarketCriteria = {
  offer: string;
  website?: string | null;
  products: string[];
  industries: string[];
  countries: string[];
  sizeBands: string[];
  technologies: string[];
};

export type MarketFilterState = {
  industries?: string[];
  sizeBands?: string[];
  territories?: string[];
  growthSignals?: string[];
  technologies?: string[];
  incumbents?: string[];
  fit?: ("high" | "partial" | "low")[];
  customerStatuses?: ("prospect" | "customer" | "blocked")[];
  activity?: ("monitored" | "untouched" | "active_hypothesis")[];
};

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

export type MarketSummary = {
  id: string;
  name: string;
  offerText: string;
  website: string | null;
  version: number;
  lastJobId: string | null;
  lastSnapshotAt: string | null;
  updatedAt: string;
};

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

export type MarketAccountsResponse = {
  market: {
    id: string;
    name: string;
    offerText: string;
    website: string | null;
    reviewedCriteria: MarketCriteria;
    filters: MarketFilterState;
    annualContractMin: number | null;
    annualContractMax: number | null;
    currency: string;
    refreshSchedule: "manual" | "daily" | "weekly";
    version: number;
    lastJobId: string | null;
  };
  rows: MarketAccountViewRow[];
  mapRows?: MarketAccountViewRow[];
  total: number;
  page: number;
  pageSize: number;
  regionalTotals: Array<{ region: string; count: number }>;
  unknownCount: number;
  coverage: {
    observedCoverageLabel: string;
    knownAccounts: number;
    highFit: number;
    monitored: number;
    activeHypotheses: number;
    untouchedHighFit: number;
  };
  filterOptions?: {
    growthSignals: string[];
    technologies: string[];
    incumbents: string[];
    industries: string[];
    sizeBands: string[];
  };
  annualPotential: {
    eligibleAccounts: number;
    minTotal: number;
    maxTotal: number;
    currency: string;
    assumptions: string;
    asOfDate: string;
  } | null;
  snapshotTime: string;
};

export async function previewMarket(body: {
  workspaceId: string;
  website?: string | null;
  offerText?: string | null;
  filters?: Partial<MarketCriteria>;
}) {
  return api<{
    previewToken: string;
    criteria: MarketCriteria;
    estimatedUnits: number;
    expiresAt: string;
  }>("/v1/markets/preview", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function previewCsvImport(body: {
  workspaceId: string;
  rows: CsvImportRowInput[];
}) {
  return api<CsvPreviewResult>("/v1/markets/import-preview", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function createMarket(
  body: {
    workspaceId: string;
    previewToken: string;
    name: string;
    reviewedCriteria: MarketCriteria;
    costCeiling: number;
    csvRows?: CsvImportRowInput[];
    approvedSubsidiaries?: CsvImportRowInput[];
  },
  idempotencyKey: string,
) {
  return api<{ marketId: string; jobId: string; status: string }>("/v1/markets", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

export async function listMarkets(workspaceId: string) {
  return api<{ markets: MarketSummary[] }>(
    `/v1/markets?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}

export async function getMarketAccounts(
  workspaceId: string,
  marketId: string,
  params?: { filters?: MarketFilterState; page?: number; pageSize?: number },
) {
  const qs = new URLSearchParams({ workspaceId });
  if (params?.page) qs.set("page", String(params.page));
  if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
  if (params?.filters) qs.set("filters", JSON.stringify(params.filters));
  return api<MarketAccountsResponse>(
    `/v1/markets/${encodeURIComponent(marketId)}/accounts?${qs.toString()}`,
  );
}

export async function updateMarket(
  workspaceId: string,
  marketId: string,
  body: {
    version: number;
    name?: string;
    filters?: MarketFilterState;
    annualContractMin?: number | null;
    annualContractMax?: number | null;
    currency?: string;
    refreshSchedule?: "manual" | "daily" | "weekly";
  },
) {
  return api<MarketSummary>(`/v1/markets/${encodeURIComponent(marketId)}`, {
    method: "PATCH",
    body: JSON.stringify({ workspaceId, ...body }),
  });
}

export async function deleteMarket(workspaceId: string, marketId: string) {
  return api<{ deleted: boolean; id: string }>(
    `/v1/markets/${encodeURIComponent(marketId)}?workspaceId=${encodeURIComponent(workspaceId)}`,
    { method: "DELETE" },
  );
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function sendMarketAccountsToMonitor(
  workspaceId: string,
  marketId: string,
  accountIds: string[],
  idempotencyKey = makeIdempotencyKey(),
) {
  return api<{ monitorId: string; monitoredCount: number; excludedCount: number }>(
    `/v1/markets/${encodeURIComponent(marketId)}/monitor`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ workspaceId, accountIds }),
    },
  );
}

export async function researchMarketAccounts(
  workspaceId: string,
  marketId: string,
  accountIds: string[],
  idempotencyKey = makeIdempotencyKey(),
) {
  return api<{ jobId: string; researchedCount: number; evidenceCreated: number; excludedCount: number }>(
    `/v1/markets/${encodeURIComponent(marketId)}/research`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ workspaceId, accountIds }),
    },
  );
}

export async function resolveMarketSubsidiary(
  workspaceId: string,
  marketId: string,
  accountId: string,
  decision: "approve" | "reject",
) {
  return api<{ marketId: string; accountId: string; status: string }>(
    `/v1/markets/${encodeURIComponent(marketId)}/subsidiaries/${encodeURIComponent(accountId)}/resolve`,
    {
      method: "POST",
      body: JSON.stringify({ workspaceId, decision }),
    },
  );
}

export async function retryJob(jobId: string) {
  return api<{ id: string; status: string }>(`/v1/jobs/${encodeURIComponent(jobId)}/retry`, {
    method: "POST",
  });
}

export async function getJobStatus(jobId: string) {
  return api<{
    id: string;
    status: "queued" | "running" | "complete" | "partial" | "failed";
    progressPct: number;
    reservedUnits: number;
    chargedUnits: number | null;
    error: { code: string; message: string } | null;
  }>(`/v1/jobs/${encodeURIComponent(jobId)}`);
}
