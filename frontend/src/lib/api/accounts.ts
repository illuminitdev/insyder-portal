import type { OpportunityStage } from "./opportunities";
import { api, API_URL, ApiError } from "./client";

export type Account = {
  id: string;
  name: string;
  domain: string | null;
  country: string | null;
  source: string;
  researchState: string;
  acceptanceState: string;
  fitScore: number | null;
  ownerUserId: string | null;
  /** Set by the account list: who has the task on this account (null = not assigned) */
  assignedToName?: string | null;
  version: number;
  updatedAt: string;
  /** Set by the account list: at least one evidence item carries an event date */
  hasDatedEvidence?: boolean;
  /** AI-written "why now?" summary and the sources it cites (JSON) */
  whyNowText?: string | null;
  whyNowCitationsJson?: string | null;
  whyNowAt?: string | null;
  /** Archived as not relevant: hidden from lists by default, restorable */
  archivedAt?: string | null;
  /** 1-sentence summary of what the company is/does (company overview) */
  companySummary?: string | null;
  /** Logo image address found on the company's website (null = none yet) */
  logoUrl?: string | null;
  /** Playbook this account belongs to */
  playbookTemplateKey?: string | null;
};

export type WhyNowCitation = { url: string; title: string | null; publishedDate: string | null };

/** Ask the research provider for a cited "why now?" summary. Uses one research unit. */
export function generateWhyNow(accountId: string, workspaceId: string) {
  return api<{ whyNow: { text: string; citations: WhyNowCitation[]; generatedAt: string } }>(
    `/v1/accounts/${accountId}/why-now`,
    { method: "POST", body: JSON.stringify({ workspaceId }) },
  );
}

/** What to sell on a signal; the names are null when no product clearly fits it */
export type SignalOpportunity = {
  productName: string | null;
  productDescription: string | null;
  angle: string | null;
  /** AI matching: why the product fits, or why none does */
  reason?: string | null;
};

/** AI product match per signal, by evidence id. Saved ones return at once; new ones take a few seconds. */
export function getSignalOpportunities(accountId: string, workspaceId: string, evidenceIds: string[]) {
  return api<{ opportunities: Record<string, SignalOpportunity> }>(
    `/v1/workspaces/${workspaceId}/accounts/${accountId}/signal-opportunities`,
    { method: "POST", body: JSON.stringify({ evidenceIds }) },
  );
}

export type EvidenceItem = {
  id: string;
  excerpt: string | null;
  sourceUrl: string;
  sourceTitle: string | null;
  publisher: string | null;
  sourceCountry: string | null;
  eventDate: string | null;
  discoveredAt: string;
  checkedAt: string;
  matchRationale: string | null;
  providerRequestRef: string | null;
  extractionVersion: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  freshness: "fresh" | "stale" | "date_unknown";
  contradiction: boolean;
  opportunity?: SignalOpportunity | null;
};

export type Signal = {
  id: string;
  evidenceId: string | null;
  kind: string;
  observedFact: string | null;
  hypothesis: string | null;
  unknownNote: string | null;
  fitComponent: number | null;
  recencyComponent: number | null;
  qualityComponent: number | null;
};

export type Fact = {
  id: string;
  fieldKey: string;
  value: string | null;
  basis: string;
  evidenceIdsJson: string;
  confirmationNote: string | null;
  confirmerUserId: string | null;
  confirmedAt: string | null;
  createdAt: string;
  supersededBy: string | null;
};

export type Decision = {
  id: string;
  fromState: string;
  toState: string;
  reasonCategory: string | null;
  reasonDetail: string | null;
  briefVersion: string | null;
  nextAction: string | null;
  ownerUserId: string | null;
  actorName: string;
  createdAt: string;
};

export type Brief = {
  account: Account & { legalName: string | null };
  owner: { id: string; name: string } | null;
  eventWindowDays: number;
  /** "ai": opportunities are fetched separately; "off": no products are set up in Settings */
  opportunityMatching?: "ai" | "keywords" | "off";
  evidence: EvidenceItem[];
  signals: Signal[];
  qualification: { id: string; version: number; rationale: string | null } | null;
  facts: Fact[];
  decisions: Decision[];
};

export type MergeCandidate = {
  id: string;
  reason: string;
  accountIdA: string;
  accountIdB: string;
  accountA?: { id: string; name: string; domain: string | null; country: string | null };
  accountB?: { id: string; name: string; domain: string | null; country: string | null };
};

export function listAccounts(
  workspaceId: string,
  filters: { acceptanceState?: string; researchState?: string; ownerUserId?: string; source?: string; archived?: "only"; playbookTemplateKey?: string } = {},
) {
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
  return api<{ accounts: Account[] }>(
    `/v1/workspaces/${workspaceId}/accounts${qs.size ? `?${qs}` : ""}`,
  );
}

/** Archive (or restore) an account judged not relevant. Research does not add results to archived accounts. */
export function setAccountArchived(accountId: string, workspaceId: string, archived: boolean) {
  return api<{ account: Account }>(`/v1/workspaces/${workspaceId}/accounts/${accountId}/archive`, {
    method: "POST",
    body: JSON.stringify({ archived }),
  });
}

/** Delete an account (tenant admin). It disappears everywhere and research does not bring it back. */
export function deleteAccount(accountId: string, workspaceId: string) {
  return api<{ ok: true }>(`/v1/workspaces/${workspaceId}/accounts/${accountId}`, { method: "DELETE" });
}

export type PipelineRow = {
  accountId: string;
  name: string;
  acceptanceState: string;
  owner: { id: string; name: string } | null;
  nextAction: string | null;
  taskType: "research" | "review" | "call" | "email" | "follow_up" | null;
  dueAt: string | null;
  /** Deal progress, recorded separately from acceptance; null when no deal exists yet */
  opportunity: {
    stage: OpportunityStage;
    valueAmount: number | null;
    currency: string;
    source: "user_entered" | "crm";
    syncStatus: "recorded" | "queued" | "synced" | "failed";
    updatedAt: string;
  } | null;
  /** Sent to the CRM? (the account's last sync) */
  crm?: { status: "recorded" | "queued" | "synced" | "failed"; syncedAt: string | null } | null;
};

export function getPipeline(workspaceId: string) {
  return api<{ rows: PipelineRow[] }>(`/v1/workspaces/${workspaceId}/pipeline`);
}

export function createAccount(
  workspaceId: string,
  body: { name: string; domain?: string; country?: string; companySummary?: string; playbookTemplateKey?: string },
) {
  return api<{ account: Account }>(`/v1/workspaces/${workspaceId}/accounts`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Edit an account's company overview sentence or playbook */
export function updateAccount(
  workspaceId: string,
  accountId: string,
  body: { companySummary?: string | null; playbookTemplateKey?: string | null },
) {
  return api<{ account: Account }>(`/v1/workspaces/${workspaceId}/accounts/${accountId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export type ImportPreview = {
  headers: string[];
  suggestedMapping: Record<string, string | null>;
  sampleRows: Array<Record<string, string>>;
  rowCount: number;
  maxRows: number;
  errors: string[];
};

export function previewImport(workspaceId: string, csvText: string) {
  return api<ImportPreview>(`/v1/workspaces/${workspaceId}/imports/preview`, {
    method: "POST",
    body: JSON.stringify({ csvText }),
  });
}

export function startImport(workspaceId: string, csvText: string, mapping: Record<string, string>) {
  return api<{ importJobId: string; status: string }>(`/v1/workspaces/${workspaceId}/imports`, {
    method: "POST",
    body: JSON.stringify({ csvText, mapping }),
  });
}

export function getImport(importJobId: string, workspaceId: string) {
  return api<{
    import: {
      id: string;
      status: string;
      totalRows: number;
      successRows: number;
      errorRows: number;
      rowErrors: string[];
    };
  }>(`/v1/imports/${importJobId}?workspaceId=${workspaceId}`);
}

export function getBrief(accountId: string, workspaceId: string) {
  return api<Brief>(`/v1/accounts/${accountId}/brief?workspaceId=${workspaceId}`);
}

export function reviewEvidence(evidenceId: string, workspaceId: string, reviewed: boolean) {
  return api<{ evidence: EvidenceItem }>(`/v1/evidence/${evidenceId}/review`, {
    method: "POST",
    body: JSON.stringify({ workspaceId, reviewed }),
  });
}

export function listMergeCandidates(workspaceId: string) {
  return api<{ candidates: MergeCandidate[] }>(`/v1/workspaces/${workspaceId}/merge-candidates`);
}

export function resolveMergeCandidate(
  workspaceId: string,
  candidateId: string,
  body: { action: "merge" | "keep_separate" | "reject"; keepAccountId?: string },
) {
  return api<{ status: string }>(
    `/v1/workspaces/${workspaceId}/merge-candidates/${candidateId}/resolve`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

export function transitionAcceptance(
  accountId: string,
  workspaceId: string,
  body: {
    toState: string;
    reasonCategory?: string;
    reasonDetail?: string;
    nextAction?: string;
    ownerUserId?: string;
    expectedVersion?: number;
  },
) {
  return api<{ fromState: string; toState: string; version: number }>(
    `/v1/accounts/${accountId}/acceptance-decisions?workspaceId=${workspaceId}`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

export function listPeople(workspaceId: string) {
  return api<{ people: Array<{ userId: string; name: string; email: string; role: string }> }>(
    `/v1/workspaces/${workspaceId}/people`,
  );
}

/** Download a file from an authenticated endpoint (CSV/TXT exports). */
export async function downloadFile(path: string, filename: string) {
  const res = await fetch(`${API_URL}${path}`, { credentials: "include" });
  if (!res.ok) {
    let message = res.statusText;
    try {
      message = (await res.json()).error?.message ?? message;
    } catch {
      // non-JSON error body
    }
    throw new ApiError(res.status, "download_failed", message);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export type ImportJob = {
  id: string;
  status: string;
  /** csv | hubspot */
  source?: string;
  totalRows: number;
  successRows: number;
  errorRows: number;
  rowErrors: string[];
  createdAt: string;
  completedAt: string | null;
};

export function listImports(workspaceId: string) {
  return api<{ imports: ImportJob[] }>(`/v1/workspaces/${workspaceId}/imports`);
}
