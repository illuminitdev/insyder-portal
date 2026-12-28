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
  nextAction: string | null;
  evidenceIdsJson: string[];
  humanLocked: boolean;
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
};

export type BuyingCommitteeResponse = {
  opportunity: {
    id: string;
    accountId: string;
    accountName: string;
    stage: string;
    score: number;
  };
  roles: CommitteeRoleRow[];
  members: CommitteeMemberRow[];
  relationships: CommitteeRelationshipRow[];
  coverage: {
    confirmed: number;
    totalRequired: number;
    ratio: number | null;
    display: string;
  };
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

export function getBuyingCommittee(workspaceId: string, opportunityId: string) {
  return api<BuyingCommitteeResponse>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/committee?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}

export function suggestBuyingCommittee(workspaceId: string, opportunityId: string) {
  return api<BuyingCommitteeResponse>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/committee/suggest`,
    {
      method: "POST",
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
      body: JSON.stringify({ workspaceId, ...patch }),
    },
  );
}

export function createCommitteeGapTask(workspaceId: string, opportunityId: string, roleKey: string) {
  return api<{ ok: true; taskId: string }>(
    `/v1/opportunities/${encodeURIComponent(opportunityId)}/committee/gap-task`,
    {
      method: "POST",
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
      body: JSON.stringify({ workspaceId, roleKey, question }),
    },
  );
}
