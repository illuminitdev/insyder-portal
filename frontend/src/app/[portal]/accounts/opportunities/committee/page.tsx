"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  GitBranch,
  Info,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { RequireCap } from "@/components/common/RequireCap";
import { LoadingState } from "@/components/common/LoadingState";
import { ErrorState } from "@/components/common/ErrorState";
import { PageHeader } from "@/components/layout/PageHeader";
import { PortalLink as Link } from "@/components/layout/PortalLink";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useWorkspace } from "@/hooks/useWorkspace";
import {
  createCommitteeGapQuestion,
  createCommitteeGapTask,
  getBuyingCommittee,
  getBuyingCommitteeByAccount,
  suggestBuyingCommittee,
  updateBuyingCommittee,
  type BuyingCommitteeResponse,
  type CommitteeInfluenceLevel,
  type CommitteeRelationshipConfidence,
  type CommitteeRelationshipKind,
} from "@/lib/api/buyingCommittee";

const ROLE_BADGE: Record<string, { tone: "green" | "amber" | "blue" | "default"; label: string }> = {
  confirmed: { tone: "green", label: "Confirmed" },
  suggested: { tone: "blue", label: "Suggested" },
  missing: { tone: "amber", label: "Missing" },
  out_of_scope: { tone: "default", label: "Out of scope" },
};

const MEMBER_BADGE: Record<string, { tone: "green" | "amber" | "blue" | "default"; label: string }> = {
  confirmed: { tone: "green", label: "Confirmed" },
  suggested: { tone: "blue", label: "Suggested" },
  rejected: { tone: "default", label: "Rejected" },
  archived: { tone: "amber", label: "Archived" },
};

function renderTextWithLinks(text: string) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, idx) => {
    if (!/^https?:\/\//i.test(part)) return <span key={idx}>{part}</span>;
    const match = part.match(/^(https?:\/\/[^\s]+?)([.,;:!?)]*)$/);
    const url = match?.[1] ?? part;
    const trailing = match?.[2] ?? "";
    return (
      <span key={idx}>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--brand-active)] underline break-all hover:opacity-80"
        >
          {url}
        </a>
        {trailing}
      </span>
    );
  });
}

export default function BuyingCommitteePage() {
  const searchParams = useSearchParams();
  const opportunityId = searchParams.get("opportunityId") ?? "";
  const accountId = searchParams.get("accountId") ?? "";
  const { workspaceId, loading: wsLoading } = useWorkspace();

  const [data, setData] = useState<BuyingCommitteeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [relError, setRelError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add role / member / relationship states
  const [customRole, setCustomRole] = useState("");
  const [selectedContactId, setSelectedContactId] = useState("");
  const [personName, setPersonName] = useState("");
  const [personTitle, setPersonTitle] = useState("");
  const [memberRoleKey, setMemberRoleKey] = useState("economic_buyer");
  const [memberInfluence, setMemberInfluence] = useState<CommitteeInfluenceLevel>("unknown");
  const [memberResponsibilities, setMemberResponsibilities] = useState("");
  const [memberPriorities, setMemberPriorities] = useState("");
  const [memberInfluenceRationale, setMemberInfluenceRationale] = useState("");
  const [memberNextAction, setMemberNextAction] = useState("");
  const [memberLastInteractionAt, setMemberLastInteractionAt] = useState("");
  const [memberSourceDate, setMemberSourceDate] = useState("");
  const [memberEvidenceIds, setMemberEvidenceIds] = useState("");
  const [memberVerificationNote, setMemberVerificationNote] = useState("");

  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    responsibilities: string;
    priorities: string;
    influence: CommitteeInfluenceLevel;
    influenceRationale: string;
    lastInteractionAt: string;
    sourceDate: string;
    nextAction: string;
    evidenceIdsText: string;
    verificationNote: string;
  } | null>(null);

  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [relKind, setRelKind] = useState<CommitteeRelationshipKind>("reports_to");
  const [relConfidence, setRelConfidence] = useState<CommitteeRelationshipConfidence>("hypothesis");
  const [relNote, setRelNote] = useState("");
  const [relEvidenceIds, setRelEvidenceIds] = useState("");
  const [relView, setRelView] = useState<"map" | "list">("map");

  const effectiveOppId = data?.opportunity?.id ?? opportunityId;

  const load = useCallback(async () => {
    if (!workspaceId || (!opportunityId && !accountId)) return;
    setLoading(true);
    try {
      const res = opportunityId
        ? await getBuyingCommittee(workspaceId, opportunityId)
        : await getBuyingCommitteeByAccount(workspaceId, accountId);
      setData(res);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load buying committee");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, opportunityId, accountId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  async function handleSuggest() {
    if (!workspaceId || !effectiveOppId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await suggestBuyingCommittee(workspaceId, effectiveOppId);
      setData(res);
      setNotice("Suggested roles from account contacts, notes & hypotheses (human decisions preserved).");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not suggest roles");
    } finally {
      setBusy(false);
    }
  }

  async function handlePatch(patch: Record<string, unknown>, successMsg: string) {
    if (!workspaceId || !effectiveOppId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await updateBuyingCommittee(workspaceId, effectiveOppId, patch);
      setData(res);
      setNotice(successMsg);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update buying committee");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddCustomRole(e: React.FormEvent) {
    e.preventDefault();
    if (!customRole.trim()) return;
    await handlePatch({ addRole: { roleLabel: customRole.trim(), required: true } }, `Added role "${customRole.trim()}".`);
    setCustomRole("");
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    const contact = data?.availableContacts.find((c) => c.id === selectedContactId);
    const finalName = contact ? contact.name : personName.trim();
    const finalTitle = contact ? contact.title : personTitle.trim() || null;
    if (!finalName) return;
    await handlePatch(
      {
        addMember: {
          contactId: contact?.id ?? null,
          personName: finalName,
          personTitle: finalTitle,
          roleKey: memberRoleKey,
          status: "confirmed",
          influence: memberInfluence,
          responsibilities: memberResponsibilities.trim() || null,
          priorities: memberPriorities.trim() || null,
          influenceRationale: memberInfluenceRationale.trim() || null,
          lastInteractionAt: memberLastInteractionAt || null,
          sourceDate: memberSourceDate || null,
          evidenceIdsJson: memberEvidenceIds
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          nextAction: memberNextAction.trim() || null,
          verificationNote: memberVerificationNote.trim() || null,
        },
      },
      `Added ${finalName} to committee.`,
    );
    setSelectedContactId("");
    setPersonName("");
    setPersonTitle("");
    setMemberResponsibilities("");
    setMemberPriorities("");
    setMemberInfluenceRationale("");
    setMemberNextAction("");
    setMemberLastInteractionAt("");
    setMemberSourceDate("");
    setMemberEvidenceIds("");
    setMemberVerificationNote("");
  }

  async function handleAddRelationship(e: React.FormEvent) {
    e.preventDefault();
    if (!workspaceId || !effectiveOppId) return;
    if (!fromId || !toId) {
      setRelError("Select both stakeholders before adding a link.");
      return;
    }
    setBusy(true);
    setRelError(null);
    setError(null);
    try {
      const res = await updateBuyingCommittee(workspaceId, effectiveOppId, {
        addRelationship: {
          fromMemberId: fromId,
          toMemberId: toId,
          kind: relKind,
          confidence: relConfidence,
          note: relNote.trim() || null,
          evidenceIdsJson: relEvidenceIds
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        },
      });
      setData(res);
      setRelNote("");
      setRelEvidenceIds("");
      setNotice("Added relationship.");
    } catch (err) {
      setRelError(err instanceof Error ? err.message : "Could not add relationship");
    } finally {
      setBusy(false);
    }
  }

  async function handleGapTask(roleKey: string) {
    if (!workspaceId || !effectiveOppId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createCommitteeGapTask(workspaceId, effectiveOppId, roleKey);
      setNotice(`Created research task (${res.taskId}) in Outreach → Tasks.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create research task");
    } finally {
      setBusy(false);
    }
  }

  async function handleGapQuestion(roleKey: string) {
    if (!workspaceId || !effectiveOppId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createCommitteeGapQuestion(workspaceId, effectiveOppId, roleKey);
      setNotice(
        res.added
          ? `Added discovery question to 30-day plan: "${res.question}"`
          : `Question ready (${res.reason ?? "no active plan yet"}): "${res.question}"`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add discovery question");
    } finally {
      setBusy(false);
    }
  }

  if (!opportunityId && !accountId) {
    return <ErrorState message="Missing opportunityId or accountId in URL." />;
  }

  return (
    <RequireCap cap="view_accounts">
      {() => (
        <div className="space-y-6">
          <PageHeader
            title={
              data?.opportunity
                ? `Buying Committee — ${data.opportunity.accountName}`
                : data?.account
                  ? `Buying Committee — ${data.account.name}`
                  : "Buying Committee Intelligence"
            }
            description="Map decision roles, verify stakeholders, track reporting/influence links, and resolve role gaps."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Link href="/accounts/opportunities">
                  <Button variant="secondary">
                    <ArrowLeft size={14} /> Opportunities
                  </Button>
                </Link>
                <Button variant="primary" disabled={busy || loading || !effectiveOppId} onClick={() => void handleSuggest()}>
                  <Sparkles size={14} /> Suggest from Contacts
                </Button>
              </div>
            }
          />

          {notice && (
            <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {notice}
              </span>
              <button type="button" onClick={() => setNotice(null)} className="text-xs underline">
                Dismiss
              </button>
            </div>
          )}

          {error && <ErrorState message={error} />}

          <div className="rounded-[12px] border border-[var(--line)] bg-[var(--soft)] px-4 py-3 text-xs text-[var(--muted)]">
            <div className="flex items-start gap-2.5">
              <Info size={16} className="mt-0.5 shrink-0 text-[var(--brand-active)]" aria-hidden />
              <div className="space-y-1">
                <p className="font-semibold text-[var(--foreground)]">How Buying Committee Intelligence is used</p>
                <p>
                  Map decision roles, track reporting and influence relationships, and spot missing stakeholders across
                  an opportunity. Confirm or reject proposed roles, protect human edits from auto-refresh, and push role
                  gaps into research tasks or <strong>AI Sales Strategist</strong> discovery questions.
                </p>
              </div>
            </div>
          </div>

          {wsLoading || loading ? (
            <LoadingState label="Loading buying committee..." />
          ) : !data ? null : !data.opportunity ? (
            <Card className="space-y-3 p-6 text-center">
              <p className="text-sm font-semibold text-[var(--foreground)]">
                No predictive opportunity detected for {data.account?.name ?? "this account"} yet
              </p>
              <p className="text-xs text-[var(--muted)]">
                Buying committees are stored per project/opportunity. Run opportunity detection first to map roles and relationships.
              </p>
              <div className="flex justify-center gap-2 pt-1">
                <Link href="/accounts/opportunities">
                  <Button variant="primary">Go to Opportunities</Button>
                </Link>
              </div>
            </Card>
          ) : (
            <>
              {data.conflicts && data.conflicts.length > 0 && (
                <Card className="border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle size={14} /> Conflicting Stakeholder Evidence ({data.conflicts.length})
                  </div>
                  <ul className="mt-1 list-disc pl-5">
                    {data.conflicts.map((c, idx) => (
                      <li key={idx}>{c.message}</li>
                    ))}
                  </ul>
                </Card>
              )}
              {/* Coverage Banner */}
              <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
                <div>
                  <p className="text-xs font-medium text-[var(--muted)]">Required Role Coverage</p>
                  <p className="mt-0.5 text-2xl font-bold text-[var(--foreground)]">{data.coverage.display}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
                  <span>{data.members.filter((m) => m.status === "confirmed").length} confirmed stakeholders</span>
                  <span>{data.relationships.length} relationship links</span>
                  {data.suppressedCount > 0 && (
                    <Badge tone="amber">{data.suppressedCount} suppressed contact(s) excluded</Badge>
                  )}
                </div>
              </Card>

              {/* 1. Role Coverage */}
              <Card className="space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">1. Decision Role Coverage</h3>
                  <form onSubmit={handleAddCustomRole} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={customRole}
                      onChange={(e) => setCustomRole(e.target.value)}
                      placeholder="Add custom role..."
                      className="h-8 rounded-lg border border-[var(--line)] px-2.5 text-xs"
                    />
                    <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs" disabled={busy}>
                      <Plus size={13} /> Add Role
                    </Button>
                  </form>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {data.roles.map((r) => {
                    const rb = ROLE_BADGE[r.status] ?? ROLE_BADGE.missing;
                    const roleMembers = data.members.filter(
                      (m) => m.roleKey === r.roleKey && m.status !== "rejected" && m.status !== "archived",
                    );
                    return (
                      <div key={r.id} className="rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[var(--foreground)]">{r.roleLabel}</span>
                          <Badge tone={rb.tone}>{rb.label}</Badge>
                        </div>
                        <p className="text-xs text-[var(--muted)]">
                          {roleMembers.length > 0
                            ? roleMembers.map((m) => m.personName).join(", ")
                            : r.gapReason || "No stakeholder mapped yet"}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                          {(r.status === "missing" || r.status === "suggested") && (
                            <>
                              <Button
                                variant="secondary"
                                className="px-2 py-1 text-[11px]"
                                disabled={busy}
                                onClick={() => void handleGapTask(r.roleKey)}
                              >
                                Create Research Task
                              </Button>
                              <Button
                                variant="secondary"
                                className="px-2 py-1 text-[11px]"
                                disabled={busy}
                                onClick={() => void handleGapQuestion(r.roleKey)}
                              >
                                Add Question to 03
                              </Button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const nextReason = window.prompt(
                                `Gap reason for ${r.roleLabel}:`,
                                r.gapReason ?? "",
                              );
                              if (nextReason === null) return;
                              void handlePatch(
                                {
                                  updateRole: {
                                    roleId: r.id,
                                    gapReason: nextReason.trim() || null,
                                  },
                                },
                                `Updated gap reason for ${r.roleLabel}.`,
                              );
                            }}
                            className="text-[11px] font-medium text-[var(--brand-active)] hover:underline"
                          >
                            Edit gap reason
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handlePatch(
                                {
                                  updateRole: {
                                    roleId: r.id,
                                    status: r.status === "out_of_scope" ? "missing" : "out_of_scope",
                                  },
                                },
                                `Updated ${r.roleLabel}.`,
                              )
                            }
                            className="text-[11px] font-medium text-[var(--muted)] hover:underline"
                          >
                            {r.status === "out_of_scope" ? "Restore to scope" : "Mark out of scope"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>

              {/* 2. Stakeholders / Members */}
              <Card className="space-y-4 p-5">
                <h3 className="text-sm font-semibold text-[var(--foreground)]">2. Stakeholders &amp; Verification</h3>

                <form onSubmit={handleAddMember} className="space-y-2 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3">
                  <div className="grid gap-2 md:grid-cols-5">
                    <select
                      value={selectedContactId}
                      onChange={(e) => setSelectedContactId(e.target.value)}
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="">Pick sourced contact (or type below)…</option>
                      {data.availableContacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.title ? `(${c.title})` : ""}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={personName}
                      onChange={(e) => setPersonName(e.target.value)}
                      placeholder="Person name (if manual)"
                      disabled={Boolean(selectedContactId)}
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs disabled:opacity-50"
                    />
                    <select
                      value={memberRoleKey}
                      onChange={(e) => setMemberRoleKey(e.target.value)}
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      {data.roles.map((r) => (
                        <option key={r.roleKey} value={r.roleKey}>
                          {r.roleLabel}
                        </option>
                      ))}
                    </select>
                    <select
                      value={memberInfluence}
                      onChange={(e) => setMemberInfluence(e.target.value as CommitteeInfluenceLevel)}
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="unknown">Influence: Unknown</option>
                      <option value="high">Influence: High</option>
                      <option value="medium">Influence: Medium</option>
                      <option value="low">Influence: Low</option>
                    </select>
                    <Button type="submit" variant="primary" className="px-3 py-1 text-xs" disabled={busy}>
                      <UserCheck size={13} /> Add Member
                    </Button>
                  </div>
                  <div className="grid gap-2 md:grid-cols-5">
                    <input
                      type="text"
                      value={personTitle}
                      onChange={(e) => setPersonTitle(e.target.value)}
                      placeholder="Job title (optional)"
                      disabled={Boolean(selectedContactId)}
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs disabled:opacity-50"
                    />
                    <input
                      type="text"
                      value={memberResponsibilities}
                      onChange={(e) => setMemberResponsibilities(e.target.value)}
                      placeholder="Responsibilities (optional)"
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    />
                    <input
                      type="text"
                      value={memberPriorities}
                      onChange={(e) => setMemberPriorities(e.target.value)}
                      placeholder="Likely priorities (optional)"
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    />
                    <input
                      type="text"
                      value={memberInfluenceRationale}
                      onChange={(e) => setMemberInfluenceRationale(e.target.value)}
                      placeholder="Influence rationale / source"
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    />
                    <input
                      type="text"
                      value={memberNextAction}
                      onChange={(e) => setMemberNextAction(e.target.value)}
                      placeholder="Next action (optional)"
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    />
                  </div>
                  <div className="grid gap-2 md:grid-cols-4">
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                      <span className="shrink-0">Last interaction</span>
                      <input
                        type="date"
                        value={memberLastInteractionAt}
                        onChange={(e) => setMemberLastInteractionAt(e.target.value)}
                        className="h-8 w-full rounded border border-[var(--line)] bg-white px-2 text-xs text-[var(--foreground)]"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                      <span className="shrink-0">Source date</span>
                      <input
                        type="date"
                        value={memberSourceDate}
                        onChange={(e) => setMemberSourceDate(e.target.value)}
                        className="h-8 w-full rounded border border-[var(--line)] bg-white px-2 text-xs text-[var(--foreground)]"
                      />
                    </label>
                    <input
                      type="text"
                      value={memberEvidenceIds}
                      onChange={(e) => setMemberEvidenceIds(e.target.value)}
                      placeholder="Evidence IDs (comma-separated, optional)"
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    />
                    <input
                      type="text"
                      value={memberVerificationNote}
                      onChange={(e) => setMemberVerificationNote(e.target.value)}
                      placeholder="Verification note (optional)"
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    />
                  </div>
                </form>

                {data.members.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[var(--muted)]">
                    No committee members yet. Click <strong>Suggest from Contacts</strong> or add one above.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {data.members.map((m) => {
                      const mb = MEMBER_BADGE[m.status] ?? MEMBER_BADGE.suggested;
                      const roleLabel = data.roles.find((r) => r.roleKey === m.roleKey)?.roleLabel ?? m.roleKey;
                      const isEditing = editingMemberId === m.id && editDraft !== null;
                      return (
                        <div
                          key={m.id}
                          className="space-y-3 rounded-lg border border-[var(--line)] p-3.5"
                        >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-[var(--foreground)]">{m.personName}</span>
                              <Badge tone={mb.tone}>{mb.label}</Badge>
                              <Badge tone="default">{roleLabel}</Badge>
                              <Badge tone="default">Influence: {m.influence}</Badge>
                            </div>
                            {m.personTitle && <p className="text-xs text-[var(--muted)]">{m.personTitle}</p>}
                            {m.responsibilities && (
                              <p className="text-xs text-[var(--muted)]">
                                <strong>Responsibilities:</strong> {m.responsibilities}
                              </p>
                            )}
                            {m.priorities && (
                              <p className="text-xs text-[var(--muted)]">
                                <strong>Priorities:</strong> {m.priorities}
                              </p>
                            )}
                            {m.influenceRationale && (
                              <p className="text-xs text-[var(--muted)]">
                                <strong>Rationale:</strong> {renderTextWithLinks(m.influenceRationale)}
                              </p>
                            )}
                            {m.nextAction && (
                              <p className="text-xs text-[var(--muted)]">
                                <strong>Next action:</strong> {m.nextAction}
                              </p>
                            )}
                            {(m.lastInteractionAt || m.sourceDate || m.verificationNote || m.verifiedAt || m.evidenceIdsJson?.length) && (
                              <p className="text-[11px] text-[var(--muted)]">
                                {m.lastInteractionAt ? `Last interaction: ${m.lastInteractionAt.slice(0, 10)} · ` : ""}
                                {m.sourceDate ? `Source date: ${m.sourceDate.slice(0, 10)} · ` : ""}
                                {m.evidenceIdsJson?.length ? `Evidence: ${m.evidenceIdsJson.join(", ")} · ` : ""}
                                {m.verifiedAt ? `Verified: ${m.verifiedAt.slice(0, 10)}` : ""}
                                {m.verificationNote ? ` — Note: ${m.verificationNote}` : ""}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {m.status !== "archived" && (
                              <Button
                                variant="secondary"
                                className="px-2.5 py-1 text-xs"
                                disabled={busy}
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingMemberId(null);
                                    setEditDraft(null);
                                  } else {
                                    setEditingMemberId(m.id);
                                    setEditDraft({
                                      responsibilities: m.responsibilities ?? "",
                                      priorities: m.priorities ?? "",
                                      influence: m.influence,
                                      influenceRationale: m.influenceRationale ?? "",
                                      lastInteractionAt: m.lastInteractionAt ? m.lastInteractionAt.slice(0, 10) : "",
                                      sourceDate: m.sourceDate ? m.sourceDate.slice(0, 10) : "",
                                      nextAction: m.nextAction ?? "",
                                      evidenceIdsText: (m.evidenceIdsJson ?? []).join(", "),
                                      verificationNote: m.verificationNote ?? "",
                                    });
                                  }
                                }}
                              >
                                {isEditing ? "Close Edit" : "Edit Details"}
                              </Button>
                            )}
                            {m.status !== "confirmed" && m.status !== "archived" && (
                              <Button
                                variant="primary"
                                className="px-2.5 py-1 text-xs"
                                disabled={busy}
                                onClick={() => {
                                  const note = window.prompt(
                                    `Optional supporting note for confirming ${m.personName}:`,
                                    m.verificationNote ?? "",
                                  );
                                  if (note === null) return;
                                  void handlePatch(
                                    {
                                      updateMember: {
                                        memberId: m.id,
                                        status: "confirmed",
                                        verificationNote: note.trim() || null,
                                      },
                                    },
                                    `Confirmed ${m.personName}.`,
                                  );
                                }}
                              >
                                <Check size={12} /> Confirm
                              </Button>
                            )}
                            {m.status !== "rejected" && m.status !== "archived" && (
                              <Button
                                variant="secondary"
                                className="px-2.5 py-1 text-xs"
                                disabled={busy}
                                onClick={() => {
                                  const note = window.prompt(
                                    `Supporting note for rejecting ${m.personName}:`,
                                    m.verificationNote ?? "",
                                  );
                                  if (note === null) return;
                                  void handlePatch(
                                    {
                                      updateMember: {
                                        memberId: m.id,
                                        status: "rejected",
                                        verificationNote: note.trim() || null,
                                      },
                                    },
                                    `Rejected ${m.personName}.`,
                                  );
                                }}
                              >
                                <X size={12} /> Reject
                              </Button>
                            )}
                            {m.status !== "archived" && (
                              <Button
                                variant="secondary"
                                className="px-2.5 py-1 text-xs"
                                disabled={busy}
                                onClick={() => {
                                  const newName = window.prompt(`Replace ${m.personName} with (full name):`);
                                  if (!newName || !newName.trim()) return;
                                  const note = window.prompt("Supporting note for replacement (optional):") ?? "";
                                  void handlePatch(
                                    {
                                      replaceMember: {
                                        memberId: m.id,
                                        personName: newName.trim(),
                                        verificationNote: note.trim() || null,
                                      },
                                    },
                                    `Replaced ${m.personName} with ${newName.trim()}.`,
                                  );
                                }}
                              >
                                <RefreshCw size={12} /> Replace
                              </Button>
                            )}
                            {m.status !== "archived" && (
                              <Button
                                variant="secondary"
                                className="px-2.5 py-1 text-xs"
                                disabled={busy}
                                onClick={() =>
                                  void handlePatch(
                                    { updateMember: { memberId: m.id, employerChanged: true } },
                                    `Archived ${m.personName} (employer changed).`,
                                  )
                                }
                              >
                                Employer Changed
                              </Button>
                            )}
                            <Button
                              variant="secondary"
                              className="px-2.5 py-1 text-xs text-red-600 hover:bg-red-50"
                              disabled={busy}
                              onClick={() =>
                                void handlePatch(
                                  { removeMemberId: m.id },
                                  `Removed ${m.personName} from committee.`,
                                )
                              }
                            >
                              <Trash2 size={12} /> Delete
                            </Button>
                          </div>
                        </div>
                        {isEditing && editDraft ? (
                          <div className="space-y-2 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3 text-xs">
                            <div className="grid gap-2 md:grid-cols-4">
                              <select
                                value={editDraft.influence}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, influence: e.target.value as CommitteeInfluenceLevel })
                                }
                                className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                              >
                                <option value="unknown">Influence: Unknown</option>
                                <option value="high">Influence: High</option>
                                <option value="medium">Influence: Medium</option>
                                <option value="low">Influence: Low</option>
                              </select>
                              <input
                                type="text"
                                value={editDraft.responsibilities}
                                onChange={(e) => setEditDraft({ ...editDraft, responsibilities: e.target.value })}
                                placeholder="Responsibilities"
                                className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                              />
                              <input
                                type="text"
                                value={editDraft.priorities}
                                onChange={(e) => setEditDraft({ ...editDraft, priorities: e.target.value })}
                                placeholder="Priorities"
                                className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                              />
                              <input
                                type="text"
                                value={editDraft.nextAction}
                                onChange={(e) => setEditDraft({ ...editDraft, nextAction: e.target.value })}
                                placeholder="Next action"
                                className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                              />
                            </div>
                            <div className="grid gap-2 md:grid-cols-4">
                              <input
                                type="text"
                                value={editDraft.influenceRationale}
                                onChange={(e) => setEditDraft({ ...editDraft, influenceRationale: e.target.value })}
                                placeholder="Influence rationale"
                                className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                              />
                              <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                                <span className="shrink-0">Last interaction</span>
                                <input
                                  type="date"
                                  value={editDraft.lastInteractionAt}
                                  onChange={(e) => setEditDraft({ ...editDraft, lastInteractionAt: e.target.value })}
                                  className="h-8 w-full rounded border border-[var(--line)] bg-white px-2 text-xs text-[var(--foreground)]"
                                />
                              </label>
                              <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                                <span className="shrink-0">Source date</span>
                                <input
                                  type="date"
                                  value={editDraft.sourceDate}
                                  onChange={(e) => setEditDraft({ ...editDraft, sourceDate: e.target.value })}
                                  className="h-8 w-full rounded border border-[var(--line)] bg-white px-2 text-xs text-[var(--foreground)]"
                                />
                              </label>
                              <input
                                type="text"
                                value={editDraft.evidenceIdsText}
                                onChange={(e) => setEditDraft({ ...editDraft, evidenceIdsText: e.target.value })}
                                placeholder="Evidence IDs (comma-separated)"
                                className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                              />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <input
                                type="text"
                                value={editDraft.verificationNote}
                                onChange={(e) => setEditDraft({ ...editDraft, verificationNote: e.target.value })}
                                placeholder="Verification note (optional)"
                                className="h-8 min-w-[240px] flex-1 rounded border border-[var(--line)] bg-white px-2 text-xs"
                              />
                              <div className="flex items-center gap-2">
                                <Button
                                  variant="secondary"
                                  className="px-2.5 py-1 text-xs"
                                  onClick={() => {
                                    setEditingMemberId(null);
                                    setEditDraft(null);
                                  }}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  variant="primary"
                                  className="px-2.5 py-1 text-xs"
                                  disabled={busy}
                                  onClick={() => {
                                    void handlePatch(
                                      {
                                        updateMember: {
                                          memberId: m.id,
                                          responsibilities: editDraft.responsibilities.trim() || null,
                                          priorities: editDraft.priorities.trim() || null,
                                          influence: editDraft.influence,
                                          influenceRationale: editDraft.influenceRationale.trim() || null,
                                          lastInteractionAt: editDraft.lastInteractionAt || null,
                                          sourceDate: editDraft.sourceDate || null,
                                          nextAction: editDraft.nextAction.trim() || null,
                                          evidenceIdsJson: editDraft.evidenceIdsText
                                            .split(",")
                                            .map((s) => s.trim())
                                            .filter(Boolean),
                                          verificationNote: editDraft.verificationNote.trim() || null,
                                        },
                                      },
                                      `Updated details for ${m.personName}.`,
                                    );
                                    setEditingMemberId(null);
                                    setEditDraft(null);
                                  }}
                                >
                                  Save Details
                                </Button>
                              </div>
                            </div>
                          </div>
                        ) : null}
                      </div>
                      );
                    })}
                  </div>
                )}
              </Card>

              {/* 3. Relationship Map (Visual SVG + Accessible List View) */}
              <Card className="space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <GitBranch size={16} className="text-[var(--brand-active)]" />
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">3. Relationship Map</h3>
                  </div>
                  <div className="flex rounded-lg border border-[var(--line)] bg-white p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setRelView("map")}
                      className={`rounded-md px-2.5 py-1 font-medium transition ${
                        relView === "map"
                          ? "bg-[var(--navy)] text-white"
                          : "text-[var(--muted)] hover:text-[var(--foreground)]"
                      }`}
                    >
                      Visual Map
                    </button>
                    <button
                      type="button"
                      onClick={() => setRelView("list")}
                      className={`rounded-md px-2.5 py-1 font-medium transition ${
                        relView === "list"
                          ? "bg-[var(--navy)] text-white"
                          : "text-[var(--muted)] hover:text-[var(--foreground)]"
                      }`}
                    >
                      List View
                    </button>
                  </div>
                </div>

                {relError ? (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {relError}
                  </div>
                ) : null}

                {data.members.length >= 2 && (
                  <form
                    onSubmit={handleAddRelationship}
                    className="grid gap-2 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3 md:grid-cols-6"
                  >
                    <select
                      value={fromId}
                      onChange={(e) => setFromId(e.target.value)}
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="">From stakeholder…</option>
                      {data.members
                        .filter((m) => m.status !== "archived" && m.status !== "rejected")
                        .map((m) => {
                          const roleLabel = data.roles.find((r) => r.roleKey === m.roleKey)?.roleLabel ?? m.roleKey;
                          return (
                            <option key={m.id} value={m.id}>
                              {m.personName} ({roleLabel})
                            </option>
                          );
                        })}
                    </select>
                    <select
                      value={relKind}
                      onChange={(e) => setRelKind(e.target.value as CommitteeRelationshipKind)}
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="reports_to">reports to</option>
                      <option value="influences">influences</option>
                      <option value="introduction_via">introduction via</option>
                    </select>
                    <select
                      value={toId}
                      onChange={(e) => setToId(e.target.value)}
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="">To stakeholder…</option>
                      {data.members
                        .filter((m) => m.status !== "archived" && m.status !== "rejected")
                        .map((m) => {
                          const roleLabel = data.roles.find((r) => r.roleKey === m.roleKey)?.roleLabel ?? m.roleKey;
                          return (
                            <option key={m.id} value={m.id}>
                              {m.personName} ({roleLabel})
                            </option>
                          );
                        })}
                    </select>
                    <select
                      value={relConfidence}
                      onChange={(e) => setRelConfidence(e.target.value as CommitteeRelationshipConfidence)}
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="hypothesis">Hypothesis (dashed)</option>
                      <option value="confirmed">Confirmed (solid)</option>
                    </select>
                    <input
                      type="text"
                      value={relNote}
                      onChange={(e) => setRelNote(e.target.value)}
                      placeholder="Note (optional)"
                      className="h-8 rounded border border-[var(--line)] bg-white px-2 text-xs"
                    />
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={relEvidenceIds}
                        onChange={(e) => setRelEvidenceIds(e.target.value)}
                        placeholder="Evidence IDs (optional)"
                        className="h-8 w-full rounded border border-[var(--line)] bg-white px-2 text-xs"
                      />
                      <Button type="submit" variant="secondary" className="shrink-0 px-3 py-1 text-xs" disabled={busy}>
                        Add Link
                      </Button>
                    </div>
                  </form>
                )}

                {data.relationships.length === 0 ? (
                  <p className="py-3 text-xs text-[var(--muted)]">No relationships mapped yet.</p>
                ) : relView === "map" ? (
                  (() => {
                    const activeMembers = data.members.filter(
                      (m) => m.status !== "rejected" && m.status !== "archived",
                    );
                    const nodes = activeMembers.length > 0 ? activeMembers : data.members;
                    const W = 900;
                    const H = Math.max(220, Math.ceil(nodes.length / 3) * 140);
                    const positions = new Map<string, { x: number; y: number }>();
                    nodes.forEach((m, i) => {
                      const col = i % 3;
                      const row = Math.floor(i / 3);
                      const colsInRow = Math.min(3, nodes.length - row * 3);
                      const x =
                        colsInRow === 1
                          ? W / 2
                          : colsInRow === 2
                            ? col === 0
                              ? 185
                              : 715
                            : col === 0
                              ? 140
                              : col === 1
                                ? 450
                                : 760;
                      const y = 75 + row * 135;
                      positions.set(m.id, { x, y });
                    });

                    return (
                      <div className="space-y-3">
                        <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[#fafaf8] p-3">
                          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto min-w-[540px] w-full">
                            <defs>
                              <marker
                                id="arrow-confirmed"
                                viewBox="0 0 10 10"
                                refX="9"
                                refY="5"
                                markerWidth="7"
                                markerHeight="7"
                                orient="auto-start-reverse"
                              >
                                <path d="M 0 1 L 10 5 L 0 9 z" fill="#0E6B67" />
                              </marker>
                              <marker
                                id="arrow-hypothesis"
                                viewBox="0 0 10 10"
                                refX="9"
                                refY="5"
                                markerWidth="7"
                                markerHeight="7"
                                orient="auto-start-reverse"
                              >
                                <path d="M 0 1 L 10 5 L 0 9 z" fill="#4F46E5" />
                              </marker>
                            </defs>

                            {data.relationships.map((rel) => {
                              const p1 = positions.get(rel.fromMemberId);
                              const p2 = positions.get(rel.toMemberId);
                              if (!p1 || !p2) return null;
                              const dx = p2.x - p1.x;
                              const dy = p2.y - p1.y;
                              const dist = Math.hypot(dx, dy) || 1;
                              // Shorten endpoints so arrows stop cleanly at node edges
                              const padX = (dx / dist) * 76;
                              const padY = (dy / dist) * 26;
                              const x1 = p1.x + padX;
                              const y1 = p1.y + padY;
                              const x2 = p2.x - padX;
                              const y2 = p2.y - padY;
                              const mx = (x1 + x2) / 2;
                              const my = (y1 + y2) / 2;
                              const isConfirmed = rel.confidence === "confirmed";
                              const color = isConfirmed ? "#0E6B67" : "#4F46E5";
                              const label = rel.kind.replace(/_/g, " ");

                              return (
                                <g key={rel.id}>
                                  <line
                                    x1={x1}
                                    y1={y1}
                                    x2={x2}
                                    y2={y2}
                                    stroke={color}
                                    strokeWidth={2.5}
                                    strokeDasharray={isConfirmed ? undefined : "7 5"}
                                    markerEnd={isConfirmed ? "url(#arrow-confirmed)" : "url(#arrow-hypothesis)"}
                                  />
                                  <rect
                                    x={mx - 48}
                                    y={my - 11}
                                    width={96}
                                    height={22}
                                    rx={11}
                                    fill="#FFFFFF"
                                    stroke={color}
                                    strokeWidth={1}
                                  />
                                  <text
                                    x={mx}
                                    y={my + 3.5}
                                    textAnchor="middle"
                                    fontSize="10"
                                    fontWeight="600"
                                    fill={color}
                                  >
                                    {label}
                                  </text>
                                </g>
                              );
                            })}

                            {nodes.map((m) => {
                              const pos = positions.get(m.id);
                              if (!pos) return null;
                              const roleLabel =
                                data.roles.find((r) => r.roleKey === m.roleKey)?.roleLabel ?? m.roleKey;
                              return (
                                <g key={m.id} transform={`translate(${pos.x - 75}, ${pos.y - 25})`}>
                                  <rect
                                    width={150}
                                    height={50}
                                    rx={10}
                                    fill="#FFFFFF"
                                    stroke={m.status === "confirmed" ? "#0E6B67" : "#CBD5E1"}
                                    strokeWidth={m.status === "confirmed" ? 2 : 1.5}
                                  />
                                  <text
                                    x={75}
                                    y={21}
                                    textAnchor="middle"
                                    fontSize="12"
                                    fontWeight="700"
                                    fill="#0D1B2A"
                                  >
                                    {m.personName.length > 18 ? `${m.personName.slice(0, 17)}…` : m.personName}
                                  </text>
                                  <text x={75} y={37} textAnchor="middle" fontSize="10" fill="#5B6777">
                                    {roleLabel.length > 22 ? `${roleLabel.slice(0, 21)}…` : roleLabel}
                                  </text>
                                </g>
                              );
                            })}
                          </svg>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--muted)]">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="inline-block h-0.5 w-6 bg-[#0E6B67]" /> Confirmed (solid)
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="inline-block w-6 border-t-2 border-dashed border-[#4F46E5]" /> Hypothesis
                            (dashed)
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {data.relationships.map((rel) => {
                            const from =
                              data.members.find((m) => m.id === rel.fromMemberId)?.personName ?? rel.fromMemberId;
                            const to =
                              data.members.find((m) => m.id === rel.toMemberId)?.personName ?? rel.toMemberId;
                            return (
                              <div
                                key={rel.id}
                                className="inline-flex items-center gap-2 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs"
                              >
                                <span className="font-medium text-[var(--foreground)]">{from}</span>
                                <ArrowRight size={11} className="text-[var(--muted)]" />
                                <span
                                  className={
                                    rel.confidence === "confirmed"
                                      ? "font-medium text-[#0E6B67]"
                                      : "font-medium text-[#4F46E5]"
                                  }
                                >
                                  {rel.kind.replace(/_/g, " ")} ({rel.confidence})
                                </span>
                                <ArrowRight size={11} className="text-[var(--muted)]" />
                                <span className="font-medium text-[var(--foreground)]">{to}</span>
                                {rel.note ? (
                                  <span className="text-[11px] text-[var(--muted)]">— {rel.note}</span>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handlePatch({ removeRelationshipId: rel.id }, "Removed link.")}
                                  className="ml-1 rounded p-0.5 text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                                  aria-label={`Delete ${from} to ${to} link`}
                                  title="Delete link"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="space-y-2">
                    {data.relationships.map((rel) => {
                      const from = data.members.find((m) => m.id === rel.fromMemberId)?.personName ?? rel.fromMemberId;
                      const to = data.members.find((m) => m.id === rel.toMemberId)?.personName ?? rel.toMemberId;
                      return (
                        <div
                          key={rel.id}
                          className={`flex items-center justify-between gap-3 rounded-lg px-3.5 py-2 text-xs ${
                            rel.confidence === "confirmed"
                              ? "border border-[var(--line)] bg-white"
                              : "border border-dashed border-[var(--line)] bg-[#fafaf8]"
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[var(--foreground)]">{from}</span>
                            <ArrowRight size={12} className="text-[var(--muted)]" />
                            <Badge tone={rel.confidence === "confirmed" ? "green" : "blue"}>
                              {rel.kind.replace(/_/g, " ")} ({rel.confidence})
                            </Badge>
                            <ArrowRight size={12} className="text-[var(--muted)]" />
                            <span className="font-semibold text-[var(--foreground)]">{to}</span>
                            {rel.note ? (
                              <span className="text-[11px] text-[var(--muted)]">— {rel.note}</span>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handlePatch({ removeRelationshipId: rel.id }, "Removed link.")}
                            className="text-red-600 hover:underline"
                            aria-label="Remove relationship"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </>
          )}
        </div>
      )}
    </RequireCap>
  );
}
