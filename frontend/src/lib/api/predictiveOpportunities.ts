import { api } from "./client";

export type PredictiveStage = "open" | "accepted" | "dismissed" | "stale" | "research_requested";
export type PredictiveScoreBand = "high" | "standard" | "low";

export type PredictiveOpportunity = {
  id: string;
  accountId: string;
  accountName: string;
  accountDomain: string | null;
  accountCountry: string | null;
  offerId: string;
  playbookId: string;
  stage: PredictiveStage;
  score: number;
  scoreBand: PredictiveScoreBand;
  factorBreakdown: {
    fit: number;
    evidence: number;
    recency: number;
    source: number;
  };
  ruleVersion: string;
  asOfTime: string;
  latestEventAt: string;
  rationale: string;
  unknowns: string[];
  contraryEvidence: string[];
  nextStep: string | null;
  ownerId: string | null;
  ownerName?: string | null;
  estimate: {
    amount: number | null;
    currency: string;
    basis: string;
    label: string;
    buyingWindow: string | null;
  } | null;
  evidenceSummaries: Array<{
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
  }>;
  revisions?: Array<{
    id: string;
    score: number;
    ruleVersion: string;
    computedAt: string;
  }>;
  activities?: Array<{
    id: string;
    kind: string;
    note: string | null;
    actorId: string;
    createdAt: string;
  }>;
  version: number;
};

export async function listPredictiveOpportunities(
  workspaceId: string,
  params?: {
    stage?: PredictiveStage;
    scoreBand?: PredictiveScoreBand;
    playbookId?: string;
    ownerId?: string;
  },
) {
  const qs = new URLSearchParams({ workspaceId });
  if (params?.stage) qs.set("stage", params.stage);
  if (params?.scoreBand) qs.set("scoreBand", params.scoreBand);
  if (params?.playbookId) qs.set("playbookId", params.playbookId);
  if (params?.ownerId) qs.set("ownerId", params.ownerId);
  return api<{ opportunities: PredictiveOpportunity[] }>(`/v1/opportunities?${qs.toString()}`);
}

export async function detectPredictiveOpportunities(
  workspaceId: string,
  idempotencyKey: string,
  playbook?: {
    offerId?: string;
    marketId?: string | null;
    playbookId?: string;
    primaryEventType?: string;
    supportingEventTypes?: string[];
    targetIndustries?: string[];
    targetSizeBands?: string[];
  },
) {
  return api<{ jobId: string; createdCount: number; updatedCount: number; staledCount: number }>(
    "/v1/opportunities/detect",
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ workspaceId, playbook }),
    },
  );
}

export async function reviewPredictiveOpportunity(
  workspaceId: string,
  opportunityId: string,
  body: {
    decision: "accept" | "request_research" | "dismiss" | "reopen";
    reason?: string;
    ownerId?: string;
    version: number;
  },
  idempotencyKey: string,
) {
  return api<PredictiveOpportunity>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/reviews`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ workspaceId, ...body }),
    },
  );
}

export async function logPredictiveActivity(
  workspaceId: string,
  opportunityId: string,
  body: { kind: "meeting" | "buyer_confirmation" | "won" | "lost"; note?: string },
  idempotencyKey?: string,
) {
  const key =
    idempotencyKey ??
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  return api<{ id: string }>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/activities`,
    {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: JSON.stringify({ workspaceId, ...body }),
    },
  );
}

export async function deletePredictiveOpportunity(workspaceId: string, opportunityId: string) {
  return api<{ ok: true }>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}?workspaceId=${encodeURIComponent(workspaceId)}`,
    { method: "DELETE" },
  );
}

export async function recomputePredictiveOpportunities(workspaceId: string) {
  return api<{ recomputed: boolean }>("/v1/opportunities/recompute", {
    method: "POST",
    body: JSON.stringify({ workspaceId }),
  });
}

export async function updatePredictiveEstimate(
  workspaceId: string,
  opportunityId: string,
  body: {
    version: number;
    estimateAmount: number | null;
    estimateCurrency?: string;
    estimateBasis?: string | null;
    estimateLabel?: "estimate" | "confirmed" | null;
    buyingWindow?: string | null;
  },
) {
  return api<PredictiveOpportunity>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/estimate`,
    {
      method: "PATCH",
      body: JSON.stringify({ workspaceId, ...body }),
    },
  );
}
