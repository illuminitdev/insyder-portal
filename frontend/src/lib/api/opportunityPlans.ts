import { api } from "./client";

export type OpportunityPlanStatus = "draft" | "approved" | "stale";

export type PlanClaim = {
  text: string;
  evidenceIds: string[];
};

export type PlanMissingRole = {
  role: string;
  verificationTask: string;
};

export type Plan30DayAction = {
  actionKey: string;
  day: 1 | 7 | 14 | 30;
  title: string;
  ownerId: string | null;
  dueAt: string;
  objective: string;
  completionCondition: string;
  approvedTaskId?: string | null;
};

export type OpportunityPlanSections = {
  whyNow: {
    summary: string;
    contraryEvidence: string[];
    claims: PlanClaim[];
  };
  whoToApproach: {
    recommendedRole: string;
    rationale: string;
    contactId: string | null;
    contactName: string | null;
    missingRoles: PlanMissingRole[];
    claims: PlanClaim[];
  };
  whatToOffer: {
    productName: string;
    likelyObjection: string;
    response: string;
    collateralCited: string[];
    caseStudies: string[];
    claims: PlanClaim[];
  };
  conversation: {
    opening: string;
    discoveryQuestions: string[];
    nextStep: string;
    budgetStatus: "unknown" | "sourced";
    timingStatus: "unknown" | "sourced";
  };
  plan30Day: Plan30DayAction[];
};

export type OpportunityPlanEstimate = {
  opportunityId: string;
  accountId: string;
  accountName: string;
  unitEstimate: number;
  evidenceCount: number;
  contactCount: number;
  missingResearchNotes: string[];
};

export type OpportunityPlanResponse = {
  opportunity: {
    id: string;
    accountId: string;
    accountName: string;
    stage: string;
    score: number;
    ownerId: string | null;
    rationale: string;
  };
  plan: {
    id: string;
    status: OpportunityPlanStatus;
    currentRevisionId: string | null;
    version: number;
    staleReasonsJson: string[];
    approvedAt: string | null;
    updatedAt: string;
  } | null;
  currentRevision: {
    id: string;
    revisionNumber: number;
    model: string;
    promptVersion: string;
    unitCost: number;
    sectionsJson: OpportunityPlanSections;
    userEdited: boolean;
    createdAt: string;
  } | null;
  revisions: Array<{
    id: string;
    revisionNumber: number;
    model: string;
    userEdited: boolean;
    createdAt: string;
  }>;
  staleReasons: string[];
  staleSections?: string[];
  evidenceList: Array<{
    id: string;
    title: string | null;
    url: string;
    excerpt: string | null;
    eventType: string;
  }>;
};

export function getOpportunityPlan(workspaceId: string, opportunityId: string) {
  return api<OpportunityPlanResponse>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/plans?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}

export function estimateOpportunityPlan(workspaceId: string, opportunityId: string) {
  return api<OpportunityPlanEstimate>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/plans/estimate?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}

export function generateOpportunityPlan(
  workspaceId: string,
  opportunityId: string,
  body: { confirmCost: boolean; preserveUserEdits?: boolean; instruction?: string },
  idempotencyKey?: string,
) {
  const key =
    idempotencyKey ??
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `gen_plan_${crypto.randomUUID()}`
      : `gen_plan_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  return api<OpportunityPlanResponse>(`/v1/opportunities/${encodeURIComponent(opportunityId)}/plans`, {
    method: "POST",
    headers: { "idempotency-key": key },
    body: JSON.stringify({ workspaceId, ...body }),
  });
}

export function updateOpportunityPlan(
  workspaceId: string,
  planId: string,
  body: { expectedVersion: number; sections: OpportunityPlanSections },
) {
  return api<OpportunityPlanResponse>(`/v1/plans/${encodeURIComponent(planId)}`, {
    method: "PATCH",
    body: JSON.stringify({ workspaceId, ...body }),
  });
}

export function approveOpportunityPlan(
  workspaceId: string,
  planId: string,
  body: { expectedVersion: number; selectedActionKeys: string[] },
  idempotencyKey?: string,
) {
  return api<{ ok: true; planId: string; createdTaskIds: string[]; plan: OpportunityPlanResponse }>(
    `/v1/plans/${encodeURIComponent(planId)}/approve`,
    {
      method: "POST",
      headers: idempotencyKey ? { "idempotency-key": idempotencyKey } : undefined,
      body: JSON.stringify({ workspaceId, ...body }),
    },
  );
}

export function createManualOpportunityPlan(workspaceId: string, opportunityId: string) {
  return api<OpportunityPlanResponse>(`/v1/opportunities/${encodeURIComponent(opportunityId)}/plans/manual`, {
    method: "POST",
    body: JSON.stringify({ workspaceId }),
  });
}

export function restoreOpportunityPlanRevision(workspaceId: string, planId: string, revisionId: string) {
  return api<OpportunityPlanResponse>(`/v1/plans/${encodeURIComponent(planId)}/restore`, {
    method: "POST",
    body: JSON.stringify({ workspaceId, revisionId }),
  });
}

export function openDraftFromOpportunityPlan(workspaceId: string, planId: string, idempotencyKey?: string) {
  const key =
    idempotencyKey ??
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `draft_plan_${crypto.randomUUID()}`
      : `draft_plan_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  return api<{ ok: true; draftId: string }>(`/v1/plans/${encodeURIComponent(planId)}/draft`, {
    method: "POST",
    headers: { "idempotency-key": key },
    body: JSON.stringify({ workspaceId }),
  });
}
