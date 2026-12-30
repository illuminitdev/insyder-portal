import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  accounts,
  activities,
  committeeMembers,
  committeeRelationships,
  committeeRoles,
  contacts,
  DEFAULT_COMMITTEE_ROLES,
  predictiveOpportunities,
  roleHypotheses,
  suppressions,
  tasks,
  type CommitteeInfluenceLevel,
  type CommitteeMemberStatus,
  type CommitteeRelationshipConfidence,
  type CommitteeRelationshipKind,
  type CommitteeRoleStatus,
} from "../db/schema/index.js";
import { notFound, unprocessable } from "../utils/errors.js";
import { newId } from "../utils/ids.js";
import { addDiscoveryQuestionToPlan } from "./opportunityPlans.js";

export type CoverageSummary = {
  confirmed: number;
  totalRequired: number;
  ratio: number | null;
  display: string;
};

/**
 * Spec §04.2: coverage = confirmed required roles / in-scope required roles ("-" when denominator is 0).
 */
export function computeCommitteeCoverage(
  roles: Array<{ roleKey: string; required: boolean; status: CommitteeRoleStatus }>,
  members: Array<{ roleKey: string; status: CommitteeMemberStatus }>,
): CoverageSummary {
  const inScopeRequired = roles.filter((r) => r.required && r.status !== "out_of_scope");
  const totalRequired = inScopeRequired.length;
  if (totalRequired === 0) {
    return { confirmed: 0, totalRequired: 0, ratio: null, display: "-" };
  }

  const confirmedRoleKeys = new Set(
    members.filter((m) => m.status === "confirmed").map((m) => m.roleKey),
  );
  const confirmed = inScopeRequired.filter(
    (r) => confirmedRoleKeys.has(r.roleKey) || r.status === "confirmed",
  ).length;

  return {
    confirmed,
    totalRequired,
    ratio: confirmed / totalRequired,
    display: `${confirmed}/${totalRequired} confirmed`,
  };
}

/**
 * Rejects circular `reports_to` chains (Spec §04.2).
 */
export function wouldCreateReportingCycle(
  existingEdges: Array<{ fromMemberId: string; toMemberId: string; kind: CommitteeRelationshipKind }>,
  newEdge: { fromMemberId: string; toMemberId: string; kind: CommitteeRelationshipKind },
): boolean {
  if (newEdge.kind !== "reports_to") return false;
  if (newEdge.fromMemberId === newEdge.toMemberId) return true;

  const adj = new Map<string, string[]>();
  for (const e of existingEdges) {
    if (e.kind !== "reports_to") continue;
    const list = adj.get(e.fromMemberId) ?? [];
    list.push(e.toMemberId);
    adj.set(e.fromMemberId, list);
  }

  // Can we reach newEdge.fromMemberId starting from newEdge.toMemberId?
  const visited = new Set<string>();
  const stack = [newEdge.toMemberId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === newEdge.fromMemberId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const next of adj.get(cur) ?? []) {
      stack.push(next);
    }
  }
  return false;
}

export function filterSuppressedContacts<T extends { email?: string | null }>(
  contactsList: T[],
  suppressionRows: Array<{ addressOrDomain: string; expiresAt: Date | null }>,
  now = new Date(),
): { allowed: T[]; excludedCount: number } {
  const active = suppressionRows
    .filter((s) => !s.expiresAt || s.expiresAt.getTime() > now.getTime())
    .map((s) => s.addressOrDomain.trim().toLowerCase())
    .filter(Boolean);
  const exactSet = new Set(active);

  const allowed: T[] = [];
  let excludedCount = 0;
  for (const c of contactsList) {
    const email = (c.email ?? "").trim().toLowerCase();
    const domain = email.includes("@") ? email.split("@")[1]! : "";
    if (email && (exactSet.has(email) || (domain && exactSet.has(domain)))) {
      excludedCount++;
    } else {
      allowed.push(c);
    }
  }
  return { allowed, excludedCount };
}

/**
 * Protects human-locked, confirmed, and rejected decisions from auto-refresh.
 */
export function filterNewCommitteeSuggestions<
  T extends { contactId: string | null; personName: string; roleKey: string },
>(
  existingMembers: Array<{
    contactId: string | null;
    personName: string;
    roleKey: string;
    status: CommitteeMemberStatus;
    humanLocked: boolean;
  }>,
  candidates: T[],
): T[] {
  return candidates.filter((cand) => {
    const duplicateOrProtected = existingMembers.some((ex) => {
      if (ex.roleKey !== cand.roleKey) return false;
      const samePerson =
        (cand.contactId && ex.contactId && cand.contactId === ex.contactId) ||
        ex.personName.trim().toLowerCase() === cand.personName.trim().toLowerCase();
      if (!samePerson) return false;
      // Never overwrite or restore rejected, confirmed, or human-locked records
      return ex.humanLocked || ex.status === "rejected" || ex.status === "confirmed" || ex.status === "suggested";
    });
    return !duplicateOrProtected;
  });
}

function mapContactToCommitteeRoleKey(buyingRole: string, title: string | null): string {
  const t = `${buyingRole} ${title ?? ""}`.toLowerCase();
  if (/cfo|finance|budget|economic|vp finance|treasur/.test(t)) return "economic_buyer";
  if (/ceo|cto|cio|coo|vp|svp|evp|chief|sponsor|head of/.test(t)) return "executive_sponsor";
  if (/procure|purchas|sourcing|vendor|commercial/.test(t)) return "procurement";
  if (/risk|security|ciso|compliance|legal|audit/.test(t)) return "risk_reviewer";
  if (/architect|engineer|network|infra|it|technical|devops|evaluator/.test(t)) return "technical_evaluator";
  if (/decision|director|manager|lead/.test(t)) return "decision_maker";
  return "technical_evaluator";
}

function roleKeyFromLabel(label: string): string {
  return (
    label
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60) || `custom_${newId("r").slice(-6)}`
  );
}

async function loadOppAndAccount(workspaceId: string, opportunityId: string) {
  const db = getDb();
  const [opp] = await db
    .select()
    .from(predictiveOpportunities)
    .where(and(eq(predictiveOpportunities.id, opportunityId), eq(predictiveOpportunities.workspaceId, workspaceId)))
    .limit(1);
  if (!opp) throw notFound("Opportunity not found");

  const [acc] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, opp.accountId), isNull(accounts.deletedAt)))
    .limit(1);
  if (!acc) throw notFound("Account not found");

  return { opp, acc };
}

async function ensureDefaultRoles(
  tenantId: string,
  workspaceId: string,
  opportunityId: string,
  accountId: string,
) {
  const db = getDb();
  const existing = await db
    .select()
    .from(committeeRoles)
    .where(eq(committeeRoles.opportunityId, opportunityId));
  if (existing.length > 0) return existing;

  const now = new Date();
  await db
    .insert(committeeRoles)
    .values(
      DEFAULT_COMMITTEE_ROLES.map((r) => ({
        id: newId("crl"),
        tenantId,
        workspaceId,
        opportunityId,
        accountId,
        roleKey: r.roleKey,
        roleLabel: r.roleLabel,
        required: r.required,
        status: "missing" as CommitteeRoleStatus,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing();

  return db.select().from(committeeRoles).where(eq(committeeRoles.opportunityId, opportunityId));
}

async function syncRoleStatuses(opportunityId: string) {
  const db = getDb();
  const roles = await db.select().from(committeeRoles).where(eq(committeeRoles.opportunityId, opportunityId));
  const members = await db.select().from(committeeMembers).where(eq(committeeMembers.opportunityId, opportunityId));

  for (const r of roles) {
    if (r.status === "out_of_scope") continue;
    const roleMembers = members.filter((m) => m.roleKey === r.roleKey && m.status !== "rejected" && m.status !== "archived");
    const nextStatus: CommitteeRoleStatus = roleMembers.some((m) => m.status === "confirmed")
      ? "confirmed"
      : roleMembers.some((m) => m.status === "suggested")
        ? "suggested"
        : "missing";
    if (nextStatus !== r.status) {
      await db
        .update(committeeRoles)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(committeeRoles.id, r.id));
    }
  }
}

/**
 * Detects conflicting evidence on committee roles (e.g. multiple confirmed stakeholders for a single-seat role
 * or a human-rejected stakeholder that also appears in active contacts).
 */
export function detectCommitteeConflicts(
  roles: Array<{ roleKey: string; roleLabel: string }>,
  members: Array<{
    id: string;
    contactId: string | null;
    personName: string;
    roleKey: string;
    status: CommitteeMemberStatus;
    influence: CommitteeInfluenceLevel;
  }>,
  availableContacts: Array<{ id: string; name: string; buyingRole: string; title: string | null }>,
): Array<{ roleKey: string; message: string }> {
  const conflicts: Array<{ roleKey: string; message: string }> = [];
  const labelByKey = new Map(roles.map((r) => [r.roleKey, r.roleLabel]));

  const confirmedByRole = new Map<string, typeof members>();
  for (const m of members) {
    if (m.status === "confirmed") {
      const list = confirmedByRole.get(m.roleKey) ?? [];
      list.push(m);
      confirmedByRole.set(m.roleKey, list);
    }
  }

  for (const [roleKey, list] of confirmedByRole.entries()) {
    if (list.length > 1) {
      const distinctLevels = new Set(list.map((m) => m.influence).filter((i) => i !== "unknown"));
      if (distinctLevels.size > 1 || roleKey === "economic_buyer" || roleKey === "decision_maker") {
        conflicts.push({
          roleKey,
          message: `Multiple confirmed stakeholders for ${labelByKey.get(roleKey) ?? roleKey}: ${list
            .map((m) => m.personName)
            .join(" vs. ")}. Verify primary authority.`,
        });
      }
    }
  }

  for (const m of members) {
    if (m.status !== "rejected") continue;
    const stillSuggested = availableContacts.find(
      (c) =>
        (m.contactId && c.id === m.contactId) ||
        c.name.trim().toLowerCase() === m.personName.trim().toLowerCase(),
    );
    if (stillSuggested && mapContactToCommitteeRoleKey(stillSuggested.buyingRole, stillSuggested.title) === m.roleKey) {
      conflicts.push({
        roleKey: m.roleKey,
        message: `${m.personName} was rejected for ${labelByKey.get(m.roleKey) ?? m.roleKey} but is still listed as ${stillSuggested.buyingRole || stillSuggested.title || "a matching contact"}.`,
      });
    }
  }

  return conflicts;
}

export async function getBuyingCommittee(workspaceId: string, opportunityId: string) {
  const { opp, acc } = await loadOppAndAccount(workspaceId, opportunityId);
  await ensureDefaultRoles(opp.tenantId, workspaceId, opp.id, acc.id);
  await syncRoleStatuses(opp.id);

  const db = getDb();
  const [roles, members, relationships, rawContacts, suppRows] = await Promise.all([
    db.select().from(committeeRoles).where(eq(committeeRoles.opportunityId, opp.id)).orderBy(asc(committeeRoles.createdAt)),
    db.select().from(committeeMembers).where(eq(committeeMembers.opportunityId, opp.id)).orderBy(desc(committeeMembers.updatedAt)),
    db.select().from(committeeRelationships).where(eq(committeeRelationships.opportunityId, opp.id)).orderBy(asc(committeeRelationships.createdAt)),
    db.select().from(contacts).where(eq(contacts.accountId, acc.id)),
    db.select().from(suppressions).where(eq(suppressions.workspaceId, workspaceId)),
  ]);

  const { allowed: availableContacts, excludedCount: suppressedCount } = filterSuppressedContacts(rawContacts, suppRows);
  const coverage = computeCommitteeCoverage(roles, members);
  const conflicts = detectCommitteeConflicts(roles, members, availableContacts);

  return {
    opportunity: {
      id: opp.id,
      accountId: acc.id,
      accountName: acc.name,
      stage: opp.stage,
      score: opp.score,
    },
    roles,
    members,
    relationships,
    coverage,
    conflicts,
    suppressedCount,
    availableContacts: availableContacts.map((c) => ({
      id: c.id,
      name: c.name,
      title: c.title,
      buyingRole: c.buyingRole,
      email: c.email,
      sourceNote: c.sourceNote,
    })),
  };
}

/**
 * §04.1: Opens Buying Committee from an account ID by resolving its latest predictive opportunity.
 */
export async function getBuyingCommitteeByAccount(workspaceId: string, accountId: string) {
  const db = getDb();
  const [acc] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.workspaceId, workspaceId), isNull(accounts.deletedAt)))
    .limit(1);
  if (!acc) throw notFound("Account not found");

  const [opp] = await db
    .select()
    .from(predictiveOpportunities)
    .where(and(eq(predictiveOpportunities.workspaceId, workspaceId), eq(predictiveOpportunities.accountId, accountId)))
    .orderBy(desc(predictiveOpportunities.score), desc(predictiveOpportunities.updatedAt))
    .limit(1);

  if (opp) {
    return getBuyingCommittee(workspaceId, opp.id);
  }

  const [rawContacts, suppRows] = await Promise.all([
    db.select().from(contacts).where(eq(contacts.accountId, acc.id)),
    db.select().from(suppressions).where(eq(suppressions.workspaceId, workspaceId)),
  ]);
  const { allowed: availableContacts, excludedCount: suppressedCount } = filterSuppressedContacts(rawContacts, suppRows);

  return {
    opportunity: null,
    account: { id: acc.id, name: acc.name },
    roles: [],
    members: [],
    relationships: [],
    coverage: { confirmed: 0, totalRequired: 0, ratio: null, display: "-" },
    conflicts: [] as Array<{ roleKey: string; message: string }>,
    suppressedCount,
    availableContacts: availableContacts.map((c) => ({
      id: c.id,
      name: c.name,
      title: c.title,
      buyingRole: c.buyingRole,
      email: c.email,
      sourceNote: c.sourceNote,
    })),
  };
}

export async function suggestBuyingCommittee(workspaceId: string, opportunityId: string, actorId: string) {
  const { opp, acc } = await loadOppAndAccount(workspaceId, opportunityId);
  await ensureDefaultRoles(opp.tenantId, workspaceId, opp.id, acc.id);

  const db = getDb();
  const [existingMembers, rawContacts, hypotheses, suppRows, activityRows] = await Promise.all([
    db.select().from(committeeMembers).where(eq(committeeMembers.opportunityId, opp.id)),
    db.select().from(contacts).where(eq(contacts.accountId, acc.id)),
    db.select().from(roleHypotheses).where(eq(roleHypotheses.accountId, acc.id)),
    db.select().from(suppressions).where(eq(suppressions.workspaceId, workspaceId)),
    db
      .select({ note: activities.note, kind: activities.kind, createdAt: activities.createdAt })
      .from(activities)
      .where(and(eq(activities.workspaceId, workspaceId), eq(activities.accountId, acc.id)))
      .orderBy(desc(activities.createdAt))
      .limit(10),
  ]);

  const { allowed: validContacts } = filterSuppressedContacts(rawContacts, suppRows);
  const activityNotesText = activityRows
    .map((a) => a.note?.trim())
    .filter((n): n is string => Boolean(n));
  const candidates: Array<{
    contactId: string | null;
    personName: string;
    personTitle: string | null;
    roleKey: string;
    responsibilities: string | null;
    influenceRationale: string | null;
    evidenceIdsJson: string[];
  }> = validContacts.map((c) => {
    const matchingNote = activityNotesText.find((n) => n.toLowerCase().includes(c.name.toLowerCase()));
    return {
      contactId: c.id,
      personName: c.name,
      personTitle: c.title,
      roleKey: mapContactToCommitteeRoleKey(c.buyingRole, `${c.title ?? ""} ${matchingNote ?? ""}`),
      responsibilities: c.title ? `Current title: ${c.title}` : null,
      influenceRationale: matchingNote
        ? `Permitted note: ${matchingNote}`
        : c.sourceNote || "Sourced contact on account",
      evidenceIdsJson: c.evidenceId ? [c.evidenceId] : [],
    };
  });

  for (const h of hypotheses) {
    if (h.contactId) continue;
    let evIds: string[] = [];
    try {
      evIds = JSON.parse(h.evidenceIdsJson ?? "[]");
    } catch {}
    candidates.push({
      contactId: null,
      personName: `Unidentified (${h.roleTitle})`,
      personTitle: h.roleTitle,
      roleKey: mapContactToCommitteeRoleKey(h.buyingRole, h.roleTitle),
      responsibilities: h.rationale,
      influenceRationale: h.rationale,
      evidenceIdsJson: evIds,
    });
  }

  const toInsert = filterNewCommitteeSuggestions(existingMembers, candidates);
  const now = new Date();
  for (const item of toInsert) {
    await db.insert(committeeMembers).values({
      id: newId("cmb"),
      tenantId: opp.tenantId,
      workspaceId,
      opportunityId: opp.id,
      accountId: acc.id,
      contactId: item.contactId,
      personName: item.personName,
      personTitle: item.personTitle,
      roleKey: item.roleKey,
      status: "suggested",
      responsibilities: item.responsibilities,
      influence: "unknown",
      influenceRationale: item.influenceRationale,
      evidenceIdsJson: item.evidenceIdsJson,
      humanLocked: false,
      createdAt: now,
      updatedAt: now,
    });
  }

  return getBuyingCommittee(workspaceId, opportunityId);
}

export type UpdateCommitteePatch = {
  addRole?: { roleLabel: string; required?: boolean };
  updateRole?: { roleId: string; status?: CommitteeRoleStatus; required?: boolean; gapReason?: string | null };
  addMember?: {
    contactId?: string | null;
    personName: string;
    personTitle?: string | null;
    roleKey: string;
    status?: CommitteeMemberStatus;
    responsibilities?: string | null;
    priorities?: string | null;
    influence?: CommitteeInfluenceLevel;
    influenceRationale?: string | null;
    lastInteractionAt?: string | null;
    sourceDate?: string | null;
    evidenceIdsJson?: string[];
    nextAction?: string | null;
    verificationNote?: string | null;
  };
  updateMember?: {
    memberId: string;
    status?: CommitteeMemberStatus;
    roleKey?: string;
    responsibilities?: string | null;
    priorities?: string | null;
    influence?: CommitteeInfluenceLevel;
    influenceRationale?: string | null;
    lastInteractionAt?: string | null;
    sourceDate?: string | null;
    evidenceIdsJson?: string[];
    nextAction?: string | null;
    verificationNote?: string | null;
    employerChanged?: boolean;
  };
  replaceMember?: {
    memberId: string;
    contactId?: string | null;
    personName: string;
    personTitle?: string | null;
    influence?: CommitteeInfluenceLevel;
    influenceRationale?: string | null;
    verificationNote?: string | null;
  };
  addRelationship?: {
    fromMemberId: string;
    toMemberId: string;
    kind: CommitteeRelationshipKind;
    confidence?: CommitteeRelationshipConfidence;
    note?: string | null;
    evidenceIdsJson?: string[];
  };
  removeRelationshipId?: string;
  removeMemberId?: string;
};

export async function updateBuyingCommittee(
  workspaceId: string,
  opportunityId: string,
  patch: UpdateCommitteePatch,
  actorId: string,
) {
  const { opp, acc } = await loadOppAndAccount(workspaceId, opportunityId);
  await ensureDefaultRoles(opp.tenantId, workspaceId, opp.id, acc.id);
  const db = getDb();
  const now = new Date();

  if (patch.addRole) {
    const key = roleKeyFromLabel(patch.addRole.roleLabel);
    await db
      .insert(committeeRoles)
      .values({
        id: newId("crl"),
        tenantId: opp.tenantId,
        workspaceId,
        opportunityId: opp.id,
        accountId: acc.id,
        roleKey: key,
        roleLabel: patch.addRole.roleLabel.trim(),
        required: patch.addRole.required ?? true,
        status: "missing",
        updatedBy: actorId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  if (patch.updateRole) {
    await db
      .update(committeeRoles)
      .set({
        ...(patch.updateRole.status !== undefined ? { status: patch.updateRole.status } : {}),
        ...(patch.updateRole.required !== undefined ? { required: patch.updateRole.required } : {}),
        ...(patch.updateRole.gapReason !== undefined ? { gapReason: patch.updateRole.gapReason } : {}),
        updatedBy: actorId,
        updatedAt: now,
      })
      .where(and(eq(committeeRoles.id, patch.updateRole.roleId), eq(committeeRoles.opportunityId, opp.id)));
  }

  if (patch.addMember) {
    const m = patch.addMember;
    const finalStatus = m.status ?? "confirmed";
    const isVerified = finalStatus === "confirmed" || finalStatus === "rejected" || finalStatus === "archived";
    await db.insert(committeeMembers).values({
      id: newId("cmb"),
      tenantId: opp.tenantId,
      workspaceId,
      opportunityId: opp.id,
      accountId: acc.id,
      contactId: m.contactId ?? null,
      personName: m.personName.trim(),
      personTitle: m.personTitle?.trim() || null,
      roleKey: m.roleKey,
      status: finalStatus,
      responsibilities: m.responsibilities?.trim() || null,
      priorities: m.priorities?.trim() || null,
      influence: m.influence ?? "unknown",
      influenceRationale: m.influenceRationale?.trim() || null,
      lastInteractionAt: m.lastInteractionAt ? new Date(m.lastInteractionAt) : null,
      sourceDate: m.sourceDate ? new Date(m.sourceDate) : null,
      evidenceIdsJson: m.evidenceIdsJson ?? [],
      nextAction: m.nextAction?.trim() || null,
      humanLocked: true,
      verifiedBy: isVerified ? actorId : null,
      verifiedAt: isVerified ? now : null,
      verificationNote: m.verificationNote?.trim() || null,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (patch.updateMember) {
    const u = patch.updateMember;
    const nextStatus = u.employerChanged ? "archived" : u.status;
    const isVerified = nextStatus === "confirmed" || nextStatus === "rejected" || nextStatus === "archived";

    let targetWhere = and(eq(committeeMembers.id, u.memberId), eq(committeeMembers.opportunityId, opp.id));
    if (u.employerChanged) {
      const [targetRow] = await db
        .select({ id: committeeMembers.id, contactId: committeeMembers.contactId })
        .from(committeeMembers)
        .where(and(eq(committeeMembers.id, u.memberId), eq(committeeMembers.opportunityId, opp.id)))
        .limit(1);
      if (targetRow?.contactId) {
        targetWhere = and(
          eq(committeeMembers.opportunityId, opp.id),
          eq(committeeMembers.contactId, targetRow.contactId),
        );
      }
    }

    await db
      .update(committeeMembers)
      .set({
        ...(nextStatus !== undefined ? { status: nextStatus } : {}),
        ...(u.roleKey !== undefined ? { roleKey: u.roleKey } : {}),
        ...(u.responsibilities !== undefined ? { responsibilities: u.responsibilities } : {}),
        ...(u.priorities !== undefined ? { priorities: u.priorities } : {}),
        ...(u.influence !== undefined ? { influence: u.influence } : {}),
        ...(u.influenceRationale !== undefined ? { influenceRationale: u.influenceRationale } : {}),
        ...(u.lastInteractionAt !== undefined
          ? { lastInteractionAt: u.lastInteractionAt ? new Date(u.lastInteractionAt) : null }
          : {}),
        ...(u.sourceDate !== undefined ? { sourceDate: u.sourceDate ? new Date(u.sourceDate) : null } : {}),
        ...(u.evidenceIdsJson !== undefined ? { evidenceIdsJson: u.evidenceIdsJson } : {}),
        ...(u.nextAction !== undefined ? { nextAction: u.nextAction } : {}),
        ...(u.verificationNote !== undefined ? { verificationNote: u.verificationNote } : {}),
        ...(u.employerChanged !== undefined ? { employerChanged: u.employerChanged } : {}),
        humanLocked: true,
        ...(isVerified ? { verifiedBy: actorId, verifiedAt: now } : {}),
        updatedAt: now,
      })
      .where(targetWhere);
  }

  if (patch.replaceMember) {
    const rep = patch.replaceMember;
    const [oldMember] = await db
      .select()
      .from(committeeMembers)
      .where(and(eq(committeeMembers.id, rep.memberId), eq(committeeMembers.opportunityId, opp.id)))
      .limit(1);
    if (!oldMember) throw notFound("Committee member to replace not found");

    await db
      .update(committeeMembers)
      .set({
        status: "rejected",
        humanLocked: true,
        verifiedBy: actorId,
        verifiedAt: now,
        verificationNote: rep.verificationNote?.trim() || `Replaced by ${rep.personName.trim()}`,
        updatedAt: now,
      })
      .where(eq(committeeMembers.id, oldMember.id));

    await db.insert(committeeMembers).values({
      id: newId("cmb"),
      tenantId: opp.tenantId,
      workspaceId,
      opportunityId: opp.id,
      accountId: acc.id,
      contactId: rep.contactId ?? null,
      personName: rep.personName.trim(),
      personTitle: rep.personTitle?.trim() || null,
      roleKey: oldMember.roleKey,
      status: "confirmed",
      influence: rep.influence ?? "unknown",
      influenceRationale: rep.influenceRationale?.trim() || null,
      humanLocked: true,
      verifiedBy: actorId,
      verifiedAt: now,
      verificationNote: rep.verificationNote?.trim() || `Replaced ${oldMember.personName}`,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (patch.addRelationship) {
    const rel = patch.addRelationship;
    const existingEdges = await db
      .select()
      .from(committeeRelationships)
      .where(eq(committeeRelationships.opportunityId, opp.id));

    if (wouldCreateReportingCycle(existingEdges, rel)) {
      throw unprocessable("Circular reporting relationship is not allowed.");
    }

    await db.insert(committeeRelationships).values({
      id: newId("cre"),
      workspaceId,
      opportunityId: opp.id,
      fromMemberId: rel.fromMemberId,
      toMemberId: rel.toMemberId,
      kind: rel.kind,
      confidence: rel.confidence ?? "hypothesis",
      note: rel.note?.trim() || null,
      evidenceIdsJson: rel.evidenceIdsJson ?? [],
      createdBy: actorId,
      createdAt: now,
    });
  }

  if (patch.removeRelationshipId) {
    await db
      .delete(committeeRelationships)
      .where(
        and(
          eq(committeeRelationships.id, patch.removeRelationshipId),
          eq(committeeRelationships.opportunityId, opp.id),
        ),
      );
  }

  if (patch.removeMemberId) {
    await db
      .delete(committeeRelationships)
      .where(
        and(
          eq(committeeRelationships.opportunityId, opp.id),
          or(
            eq(committeeRelationships.fromMemberId, patch.removeMemberId),
            eq(committeeRelationships.toMemberId, patch.removeMemberId),
          ),
        ),
      );
    await db
      .delete(committeeMembers)
      .where(
        and(
          eq(committeeMembers.id, patch.removeMemberId),
          eq(committeeMembers.opportunityId, opp.id),
        ),
      );
  }

  return getBuyingCommittee(workspaceId, opportunityId);
}

export async function createCommitteeGapTask(
  workspaceId: string,
  opportunityId: string,
  roleKey: string,
  actorId: string,
) {
  const { opp, acc } = await loadOppAndAccount(workspaceId, opportunityId);
  const db = getDb();
  const [role] = await db
    .select()
    .from(committeeRoles)
    .where(and(eq(committeeRoles.opportunityId, opp.id), eq(committeeRoles.roleKey, roleKey)))
    .limit(1);
  if (!role) throw notFound("Committee role not found");

  const idempotencyKey = `committee_gap:${opp.id}:${role.roleKey}`;
  const candidateId = newId("tsk");
  const now = new Date();
  await db
    .insert(tasks)
    .values({
      id: candidateId,
      tenantId: opp.tenantId,
      workspaceId,
      accountId: acc.id,
      type: "research",
      ownerUserId: opp.ownerId || actorId,
      dueAt: new Date(now.getTime() + 3 * 86_400_000),
      instruction: `Identify and verify ${role.roleLabel} at ${acc.name} for Buying Committee.`,
      status: "open",
      priority: "normal",
      idempotencyKey,
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: [tasks.workspaceId, tasks.idempotencyKey] });

  const [taskRow] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.idempotencyKey, idempotencyKey)))
    .limit(1);

  return { ok: true, taskId: taskRow?.id ?? candidateId };
}

export async function createCommitteeGapQuestion(
  workspaceId: string,
  opportunityId: string,
  roleKey: string,
  actorId: string,
  customQuestion?: string,
) {
  const { opp, acc } = await loadOppAndAccount(workspaceId, opportunityId);
  const db = getDb();
  const [role] = await db
    .select()
    .from(committeeRoles)
    .where(and(eq(committeeRoles.opportunityId, opp.id), eq(committeeRoles.roleKey, roleKey)))
    .limit(1);
  if (!role) throw notFound("Committee role not found");

  const question =
    customQuestion?.trim() ||
    `Who holds the ${role.roleLabel} responsibility at ${acc.name} and how are they involved in sign-off?`;
  const result = await addDiscoveryQuestionToPlan(workspaceId, opp.id, question, actorId);
  return { ...result, roleKey: role.roleKey, roleLabel: role.roleLabel, question };
}
