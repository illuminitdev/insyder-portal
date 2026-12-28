import { api } from "./client";

export type CommitteeRoleStatus = "missing" | "suggested" | "confirmed" | "out_of_scope";
export type CommitteeMemberStatus = "suggested" | "confirmed" | "rejected" | "archived";
export type CommitteeInfluenceLevel = "high" | "medium" | "low" | "unknown";
export type CommitteeRelationshipKind = "reports_to" | "influences" | "introduction_via";
export type CommitteeRelationshipConfidence = "hypothesis" | "confirmed";

export type CommitteeRoleRow = {
  id: string;
  roleKey: string;
  roleLabel: string;
  required: boolean;
  status: CommitteeRoleStatus;
  gapReason: string | null;
};

export type CommitteeMemberRow = {
  id: string;
  contactId: string | null;
  personName: string;
  personTitle: string | null;
  roleKey: string;
  status: CommitteeMemberStatus;
  responsibilities: string | null;
  priorities: string | null;
  influence: CommitteeInfluenceLevel;
  influenceRationale: string | null;
  lastInteractionAt: string | null;
  sourceDate: string | null;
  nextAction: string | null;
  evidenceIdsJson: string[];
  humanLocked: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  verificationNote: string | null;
  employerChanged: boolean;
};

export type CommitteeRelationshipRow = {
  id: string;
  fromMemberId: string;
  toMemberId: string;
  kind: CommitteeRelationshipKind;
  confidence: CommitteeRelationshipConfidence;
  note: string | null;
  evidenceIdsJson?: string[];
};

export type BuyingCommitteeResponse = {
  opportunity: {
    id: string;
    accountId: string;
    accountName: string;
    stage: string;
    score: number;
  } | null;
  account?: { id: string; name: string };
  roles: CommitteeRoleRow[];
  members: CommitteeMemberRow[];
  relationships: CommitteeRelationshipRow[];
  coverage: {
    confirmed: number;
    totalRequired: number;
    ratio: number | null;
    display: string;
  };
  conflicts?: Array<{ roleKey: string; message: string }>;
  suppressedCount: number;
  availableContacts: Array<{
    id: string;
    name: string;
    title: string | null;
    buyingRole: string;
    email: string | null;
    sourceNote: string | null;
  }>;
};

function makeIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getBuyingCommittee(workspaceId: string, opportunityId: string) {
  return api<BuyingCommitteeResponse>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/committee?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}

export function getBuyingCommitteeByAccount(workspaceId: string, accountId: string) {
  return api<BuyingCommitteeResponse>(
    `/v1/accounts/${encodeURIComponent(accountId)}/committee?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}

export function suggestBuyingCommittee(workspaceId: string, opportunityId: string) {
  return api<BuyingCommitteeResponse>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/committee/suggest`,
    {
      method: "POST",
      headers: { "idempotency-key": makeIdempotencyKey("bc_suggest") },
      body: JSON.stringify({ workspaceId }),
    },
  );
}

export function updateBuyingCommittee(
  workspaceId: string,
  opportunityId: string,
  patch: Record<string, unknown>,
) {
  return api<BuyingCommitteeResponse>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/committee`,
    {
      method: "PATCH",
      headers: { "idempotency-key": makeIdempotencyKey("bc_patch") },
      body: JSON.stringify({ workspaceId, ...patch }),
    },
  );
}

export function createCommitteeGapTask(workspaceId: string, opportunityId: string, roleKey: string) {
  return api<{ ok: true; taskId: string }>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/committee/gap-task`,
    {
      method: "POST",
      headers: { "idempotency-key": makeIdempotencyKey("bc_task") },
      body: JSON.stringify({ workspaceId, roleKey }),
    },
  );
}

export function createCommitteeGapQuestion(
  workspaceId: string,
  opportunityId: string,
  roleKey: string,
  question?: string,
) {
  return api<{ ok: boolean; added: boolean; reason?: string; planId?: string; question: string }>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/committee/gap-question`,
    {
      method: "POST",
      headers: { "idempotency-key": makeIdempotencyKey("bc_question") },
      body: JSON.stringify({ workspaceId, roleKey, question }),
    },
  );
}
