"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileText,
  Info,
  Mail,
  RefreshCw,
  Save,
  Sparkles,
} from "lucide-react";
import { RequireCap } from "@/components/common/RequireCap";
import { LoadingState } from "@/components/common/LoadingState";
import { ErrorState } from "@/components/common/ErrorState";
import { PageHeader } from "@/components/layout/PageHeader";
import { PortalLink as Link } from "@/components/layout/PortalLink";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";
import { useWorkspace } from "@/hooks/useWorkspace";
import { listMemberships, type MembershipRow } from "@/lib/api/memberships";
import { formatDate } from "@/lib/utils/dates";
import {
  approveOpportunityPlan,
  createManualOpportunityPlan,
  estimateOpportunityPlan,
  generateOpportunityPlan,
  getOpportunityPlan,
  openDraftFromOpportunityPlan,
  restoreOpportunityPlanRevision,
  updateOpportunityPlan,
  type OpportunityPlanEstimate,
  type OpportunityPlanResponse,
  type OpportunityPlanSections,
  type PlanClaim,
} from "@/lib/api/opportunityPlans";

function toStringArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.filter((v): v is string => typeof v === "string");
  if (typeof val === "string") return val.split(",").map((s) => s.trim()).filter(Boolean);
  return [];
}

function normalizePlanSections(raw: OpportunityPlanSections): OpportunityPlanSections {
  return {
    ...raw,
    whyNow: {
      ...raw.whyNow,
      contraryEvidence: toStringArray(raw.whyNow?.contraryEvidence),
      claims: Array.isArray(raw.whyNow?.claims) ? raw.whyNow.claims : [],
    },
    whoToApproach: {
      ...raw.whoToApproach,
      missingRoles: Array.isArray(raw.whoToApproach?.missingRoles) ? raw.whoToApproach.missingRoles : [],
      claims: Array.isArray(raw.whoToApproach?.claims) ? raw.whoToApproach.claims : [],
    },
    whatToOffer: {
      ...raw.whatToOffer,
      collateralCited: toStringArray(raw.whatToOffer?.collateralCited),
      caseStudies: toStringArray(raw.whatToOffer?.caseStudies),
      claims: Array.isArray(raw.whatToOffer?.claims) ? raw.whatToOffer.claims : [],
    },
    conversation: {
      ...raw.conversation,
      discoveryQuestions: toStringArray(raw.conversation?.discoveryQuestions),
    },
    plan30Day: Array.isArray(raw.plan30Day) ? raw.plan30Day : [],
  };
}

export default function OpportunityPlanPage() {
  const searchParams = useSearchParams();
  const opportunityId = searchParams.get("opportunityId") ?? "";
  const { workspaceId, loading: wsLoading } = useWorkspace();

  const [data, setData] = useState<OpportunityPlanResponse | null>(null);
  const [estimate, setEstimate] = useState<OpportunityPlanEstimate | null>(null);
  const [members, setMembers] = useState<MembershipRow[]>([]);
  const [sections, setSections] = useState<OpportunityPlanSections | null>(null);
  const [selectedActions, setSelectedActions] = useState<Set<string>>(() => new Set());
  const [restoreRevId, setRestoreRevId] = useState("");
  const [instruction, setInstruction] = useState("");
  const [regenModalOpen, setRegenModalOpen] = useState(false);
  const [preserveEdits, setPreserveEdits] = useState(true);
  const [genFailed, setGenFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId || !opportunityId) return;
    setLoading(true);
    try {
      const [planRes, estRes, memRes] = await Promise.all([
        getOpportunityPlan(workspaceId, opportunityId),
        estimateOpportunityPlan(workspaceId, opportunityId).catch(() => null),
        listMemberships(workspaceId).catch(() => ({ memberships: [] })),
      ]);
      setData(planRes);
      setEstimate(estRes);
      setMembers(memRes.memberships ?? []);
      if (planRes.currentRevision) {
        const nextSections = normalizePlanSections(planRes.currentRevision.sectionsJson);
        setSections(nextSections);
        setSelectedActions(new Set(nextSections.plan30Day.map((a) => a.actionKey)));
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load sales plan");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, opportunityId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  async function handleGenerate(opts?: { preserveUserEdits?: boolean }) {
    if (!workspaceId || !opportunityId) return;
    setBusy(true);
    setError(null);
    setGenFailed(false);
    try {
      const res = await generateOpportunityPlan(workspaceId, opportunityId, {
        confirmCost: true,
        preserveUserEdits: opts?.preserveUserEdits,
        instruction: instruction.trim() || undefined,
      });
      setData(res);
      if (res.currentRevision) {
        const nextSections = normalizePlanSections(res.currentRevision.sectionsJson);
        setSections(nextSections);
        setSelectedActions(new Set(nextSections.plan30Day.map((a) => a.actionKey)));
      }
      setRegenModalOpen(false);
      setNotice("30-day sales plan generated.");
    } catch (e) {
      setGenFailed(true);
      setError(e instanceof Error ? e.message : "Could not generate plan");
    } finally {
      setBusy(false);
    }
  }

  async function handleManualFallback() {
    if (!workspaceId || !opportunityId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createManualOpportunityPlan(workspaceId, opportunityId);
      setData(res);
      if (res.currentRevision) {
        const nextSections = normalizePlanSections(res.currentRevision.sectionsJson);
        setSections(nextSections);
        setSelectedActions(new Set(nextSections.plan30Day.map((a) => a.actionKey)));
      }
      setGenFailed(false);
      setNotice("Opened manual plan editor (0 research units used).");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open manual editor");
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreRevision(revisionId: string) {
    if (!workspaceId || !data?.plan) return;
    setBusy(true);
    setError(null);
    try {
      const res = await restoreOpportunityPlanRevision(workspaceId, data.plan.id, revisionId);
      setData(res);
      if (res.currentRevision) {
        const nextSections = normalizePlanSections(res.currentRevision.sectionsJson);
        setSections(nextSections);
        setSelectedActions(new Set(nextSections.plan30Day.map((a) => a.actionKey)));
      }
      setRestoreRevId("");
      setNotice("Restored selected revision.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not restore revision");
    } finally {
      setBusy(false);
    }
  }

  async function handleSave() {
    if (!workspaceId || !data?.plan || !sections) return;
    setBusy(true);
    setError(null);
    try {
      const res = await updateOpportunityPlan(workspaceId, data.plan.id, {
        expectedVersion: data.plan.version,
        sections,
      });
      setData(res);
      if (res.currentRevision) {
        const nextSections = res.currentRevision.sectionsJson;
        setSections(nextSections);
        setSelectedActions(new Set(nextSections.plan30Day.map((a) => a.actionKey)));
      }
      setNotice("Saved plan edits.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save edits");
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove() {
    if (!workspaceId || !data?.plan) return;
    setBusy(true);
    setError(null);
    try {
      const idemKey = `approve_${data.plan.id}_v${data.plan.version}_${Array.from(selectedActions).sort().join(",")}`;
      const res = await approveOpportunityPlan(
        workspaceId,
        data.plan.id,
        {
          expectedVersion: data.plan.version,
          selectedActionKeys: Array.from(selectedActions),
        },
        idemKey,
      );
      setData(res.plan);
      if (res.plan.currentRevision) setSections(res.plan.currentRevision.sectionsJson);
      setNotice(`Plan approved. ${res.createdTaskIds.length} task(s) synced to Outreach Tasks (no messages sent).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not approve plan");
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenDraft() {
    if (!workspaceId || !data?.plan) return;
    setBusy(true);
    setError(null);
    try {
      const res = await openDraftFromOpportunityPlan(workspaceId, data.plan.id);
      setNotice(`Created outreach draft (${res.draftId}). Open Outreach → Drafts to review and send manually.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create outreach draft");
    } finally {
      setBusy(false);
    }
  }

  if (!opportunityId) {
    return <ErrorState message="Missing opportunityId in URL." />;
  }

  return (
    <RequireCap cap="view_accounts">
      {() => (
      <div className="space-y-6">
        <PageHeader
          title={data ? `AI Sales Strategist — ${data.opportunity.accountName}` : "AI Sales Strategist"}
          description="Build an editable, source-backed 30-day engagement plan and approve selected follow-up tasks."
          actions={
            <div className="flex items-center gap-2">
              <Link href={`/accounts/opportunities/committee?opportunityId=${encodeURIComponent(opportunityId)}`}>
                <Button variant="secondary">Buying Committee</Button>
              </Link>
              <Link href="/accounts/opportunities">
                <Button variant="secondary">
                  <ArrowLeft size={14} /> Back to Opportunities
                </Button>
              </Link>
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
              <p className="font-semibold text-[var(--foreground)]">How AI Sales Strategist is used</p>
              <p>
                Turn a detected opportunity—along with its <strong>Buying Committee</strong> roles and verified
                evidence—into an editable, source-backed 30-day engagement plan with discovery questions and dated
                actions. Review claim-to-source links and approve selected actions into follow-up tasks or{" "}
                <strong>Outreach</strong> drafts without sending messages automatically.
              </p>
            </div>
          </div>
        </div>

        {wsLoading || loading ? (
          <LoadingState label="Loading sales strategist..." />
        ) : !data ? null : (
          <>
            {data.staleReasons.length > 0 && (
              <Card className="border-amber-300 bg-amber-50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 text-xs text-amber-950">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle size={14} /> Underlying sources changed — plan marked stale
                    </div>
                    <ul className="list-disc pl-5">
                      {data.staleReasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                  <Button variant="secondary" disabled={busy} onClick={() => setRegenModalOpen(true)}>
                    <RefreshCw size={13} /> Regenerate Plan (1 unit)
                  </Button>
                </div>
              </Card>
            )}

            {!data.plan ? (
              <Card className="space-y-4 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-[var(--foreground)]">
                      Generate 30-Day Engagement Plan
                    </h3>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      Estimated cost: <strong>{estimate?.unitEstimate ?? 1} research unit</strong> ·{" "}
                      {estimate?.evidenceCount ?? data.evidenceList.length} active evidence items ·{" "}
                      {estimate?.contactCount ?? 0} verified contacts
                    </p>
                  </div>
                  <Badge tone="green">Score {data.opportunity.score}/100</Badge>
                </div>

                {estimate?.missingResearchNotes.length ? (
                  <div className="rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3 text-xs text-[var(--muted)]">
                    {estimate.missingResearchNotes.map((n, i) => (
                      <p key={i}>• {n}</p>
                    ))}
                  </div>
                ) : null}

                <input
                  type="text"
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder="Optional guidance (e.g. emphasize colocation timeline or multi-site rollout)..."
                  className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm"
                />

                <div className="flex flex-wrap justify-end gap-2">
                  {genFailed && (
                    <Button variant="secondary" disabled={busy} onClick={() => void handleManualFallback()}>
                      <FileText size={14} /> Open Manual Plan Editor (0 units)
                    </Button>
                  )}
                  <Button variant="primary" disabled={busy || data.opportunity.stage !== "accepted"} onClick={() => void handleGenerate()}>
                    <Sparkles size={14} /> {busy ? "Generating…" : "Confirm 1 unit & Generate Plan"}
                  </Button>
                </div>
              </Card>
            ) : sections ? (
              <div className="space-y-5">
                <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge tone={data.plan.status === "approved" ? "green" : data.plan.status === "stale" ? "amber" : "blue"}>
                      {data.plan.status}
                    </Badge>
                    <span className="text-[var(--muted)]">
                      Rev {data.currentRevision?.revisionNumber ?? 1} · {data.currentRevision?.model} · Updated{" "}
                      {formatDate(data.plan.updatedAt)}
                    </span>
                    {data.revisions.length > 1 ? (
                      <div className="flex items-center gap-1.5">
                        <select
                          value={restoreRevId}
                          onChange={(e) => setRestoreRevId(e.target.value)}
                          className="h-7 rounded border border-[var(--line)] bg-white px-2 text-xs text-[var(--foreground)]"
                          aria-label="Restore previous revision"
                        >
                          <option value="">Select revision…</option>
                          {data.revisions
                            .filter((r) => r.id !== data.currentRevision?.id)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                Rev {r.revisionNumber} ({r.model}) · {formatDate(r.createdAt)}
                              </option>
                            ))}
                        </select>
                        <Button
                          variant="secondary"
                          className="h-7 px-2.5 py-0 text-xs"
                          disabled={busy || !restoreRevId}
                          onClick={() => {
                            if (restoreRevId) void handleRestoreRevision(restoreRevId);
                          }}
                        >
                          Restore
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" disabled={busy} onClick={() => setRegenModalOpen(true)}>
                      <RefreshCw size={14} /> Regenerate (1 unit)
                    </Button>
                    <Button variant="secondary" disabled={busy} onClick={() => void handleSave()}>
                      <Save size={14} /> Save Edits
                    </Button>
                    <Button variant="secondary" disabled={busy} onClick={() => void handleOpenDraft()}>
                      <Mail size={14} /> Open Draft in Outreach
                    </Button>
                    <Button variant="primary" disabled={busy} onClick={() => void handleApprove()}>
                      <FileText size={14} /> Approve &amp; Create Selected Tasks ({selectedActions.size})
                    </Button>
                  </div>
                </Card>

                {/* 1. Why Now */}
                <Card className="space-y-3 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">1. Why Now</h3>
                    {data.staleSections?.includes("whyNow") && <Badge tone="amber">Stale section</Badge>}
                  </div>
                  <textarea
                    rows={3}
                    value={sections.whyNow.summary}
                    onChange={(e) =>
                      setSections({ ...sections, whyNow: { ...sections.whyNow, summary: e.target.value } })
                    }
                    className="w-full rounded-lg border border-[var(--line)] p-3 text-sm"
                  />
                  {sections.whyNow.claims.length > 0 && (
                    <div className="space-y-1 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-2.5 text-xs">
                      <p className="font-medium text-[var(--foreground)]">Claim-to-Source Links:</p>
                      {sections.whyNow.claims.map((c: PlanClaim, i: number) => (
                        <div key={i} className="flex flex-wrap items-center gap-1.5 text-[var(--muted)]">
                          <span>• {c.text}</span>
                          {c.evidenceIds.map((evId) => {
                            const ev = data.evidenceList.find((x) => x.id === evId);
                            return ev ? (
                              <a
                                key={evId}
                                href={ev.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded bg-white px-1.5 py-0.5 text-[11px] text-[var(--brand-active)] underline"
                              >
                                [{ev.title || ev.eventType}] <ExternalLink size={10} />
                              </a>
                            ) : (
                              <Badge key={evId} tone="amber">
                                Withdrawn: {evId}
                              </Badge>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  )}
                  {sections.whyNow.contraryEvidence.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      <strong>Contrary evidence:</strong> {sections.whyNow.contraryEvidence.join(" · ")}
                    </div>
                  )}
                </Card>

                {/* 2. Who to Approach */}
                <Card className="space-y-3 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">2. Who to Approach</h3>
                    {data.staleSections?.includes("whoToApproach") && <Badge tone="amber">Stale section</Badge>}
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                      Recommended Role
                      <input
                        type="text"
                        value={sections.whoToApproach.recommendedRole}
                        onChange={(e) =>
                          setSections({
                            ...sections,
                            whoToApproach: { ...sections.whoToApproach, recommendedRole: e.target.value },
                          })
                        }
                        className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                      />
                    </label>
                    <div className="space-y-1 text-xs font-medium text-[var(--muted)]">
                      <span>Verified Contact</span>
                      <div className="flex h-9 items-center rounded-lg border border-[var(--line)] bg-[#fafaf8] px-3 text-sm text-[var(--foreground)]">
                        {sections.whoToApproach.contactName || "None attached (verify via discovery task)"}
                      </div>
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={sections.whoToApproach.rationale}
                    onChange={(e) =>
                      setSections({
                        ...sections,
                        whoToApproach: { ...sections.whoToApproach, rationale: e.target.value },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--line)] p-3 text-sm"
                  />
                  {sections.whoToApproach.missingRoles.length > 0 && (
                    <div className="space-y-1 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3 text-xs">
                      <p className="font-semibold text-[var(--foreground)]">Missing decision roles to verify:</p>
                      {sections.whoToApproach.missingRoles.map((m, i) => (
                        <p key={i} className="text-[var(--muted)]">
                          <strong>{m.role}:</strong> {m.verificationTask}
                        </p>
                      ))}
                    </div>
                  )}
                  {sections.whoToApproach.claims.length > 0 && (
                    <div className="space-y-1 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-2.5 text-xs">
                      <p className="font-medium text-[var(--foreground)]">Claim-to-Source Links:</p>
                      {sections.whoToApproach.claims.map((c: PlanClaim, i: number) => (
                        <div key={i} className="flex flex-wrap items-center gap-1.5 text-[var(--muted)]">
                          <span>• {c.text}</span>
                          {c.evidenceIds.map((evId) => {
                            const ev = data.evidenceList.find((x) => x.id === evId);
                            return ev ? (
                              <a
                                key={evId}
                                href={ev.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded bg-white px-1.5 py-0.5 text-[11px] text-[var(--brand-active)] underline"
                              >
                                [{ev.title || ev.eventType}] <ExternalLink size={10} />
                              </a>
                            ) : (
                              <Badge key={evId} tone="amber">
                                Withdrawn: {evId}
                              </Badge>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                {/* 3. What to Offer */}
                <Card className="space-y-3 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">3. What to Offer</h3>
                    {data.staleSections?.includes("whatToOffer") && <Badge tone="amber">Stale section</Badge>}
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                      Matching Product / Offer
                      <input
                        type="text"
                        value={sections.whatToOffer.productName}
                        onChange={(e) =>
                          setSections({
                            ...sections,
                            whatToOffer: { ...sections.whatToOffer, productName: e.target.value },
                          })
                        }
                        className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                      />
                    </label>
                    <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                      Likely Objection
                      <input
                        type="text"
                        value={sections.whatToOffer.likelyObjection}
                        onChange={(e) =>
                          setSections({
                            ...sections,
                            whatToOffer: { ...sections.whatToOffer, likelyObjection: e.target.value },
                          })
                        }
                        className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                      />
                    </label>
                  </div>
                  <textarea
                    rows={2}
                    value={sections.whatToOffer.response}
                    onChange={(e) =>
                      setSections({
                        ...sections,
                        whatToOffer: { ...sections.whatToOffer, response: e.target.value },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--line)] p-3 text-sm"
                  />
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                      Approved Collateral Cited (comma-separated)
                      <input
                        type="text"
                        value={toStringArray(sections.whatToOffer.collateralCited).join(", ")}
                        onChange={(e) =>
                          setSections({
                            ...sections,
                            whatToOffer: {
                              ...sections.whatToOffer,
                              collateralCited: e.target.value
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean),
                            },
                          })
                        }
                        placeholder="e.g. 99.99% uptime SLA, ISO 27001 brief"
                        className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-xs text-[var(--foreground)]"
                      />
                    </label>
                    <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                      Approved Case Studies (comma-separated, leave blank if none)
                      <input
                        type="text"
                        value={toStringArray(sections.whatToOffer.caseStudies).join(", ")}
                        onChange={(e) =>
                          setSections({
                            ...sections,
                            whatToOffer: {
                              ...sections.whatToOffer,
                              caseStudies: e.target.value
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean),
                            },
                          })
                        }
                        placeholder="Leave blank unless matching case study exists"
                        className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-xs text-[var(--foreground)]"
                      />
                    </label>
                  </div>
                  {sections.whatToOffer.claims.length > 0 && (
                    <div className="space-y-1 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-2.5 text-xs">
                      <p className="font-medium text-[var(--foreground)]">Claim-to-Source Links:</p>
                      {sections.whatToOffer.claims.map((c: PlanClaim, i: number) => (
                        <div key={i} className="flex flex-wrap items-center gap-1.5 text-[var(--muted)]">
                          <span>• {c.text}</span>
                          {c.evidenceIds.map((evId) => {
                            const ev = data.evidenceList.find((x) => x.id === evId);
                            return ev ? (
                              <a
                                key={evId}
                                href={ev.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded bg-white px-1.5 py-0.5 text-[11px] text-[var(--brand-active)] underline"
                              >
                                [{ev.title || ev.eventType}] <ExternalLink size={10} />
                              </a>
                            ) : (
                              <Badge key={evId} tone="amber">
                                Withdrawn: {evId}
                              </Badge>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                {/* 4. Conversation */}
                <Card className="space-y-3 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">4. Conversation Guide</h3>
                    <div className="flex gap-2 text-xs">
                      <Badge tone="default">Budget: {sections.conversation.budgetStatus}</Badge>
                      <Badge tone="default">Timing: {sections.conversation.timingStatus}</Badge>
                    </div>
                  </div>
                  <label className="block space-y-1 text-xs font-medium text-[var(--muted)]">
                    Draft Opening
                    <textarea
                      rows={2}
                      value={sections.conversation.opening}
                      onChange={(e) =>
                        setSections({
                          ...sections,
                          conversation: { ...sections.conversation, opening: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-[var(--line)] p-3 text-sm text-[var(--foreground)]"
                    />
                  </label>
                  <div className="space-y-2">
                    <span className="text-xs font-medium text-[var(--muted)]">Discovery Questions</span>
                    {sections.conversation.discoveryQuestions.map((q, idx) => (
                      <input
                        key={idx}
                        type="text"
                        value={q}
                        onChange={(e) => {
                          const next = [...sections.conversation.discoveryQuestions];
                          next[idx] = e.target.value;
                          setSections({
                            ...sections,
                            conversation: { ...sections.conversation, discoveryQuestions: next },
                          });
                        }}
                        className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm"
                      />
                    ))}
                  </div>
                  <label className="block space-y-1 text-xs font-medium text-[var(--muted)]">
                    Proposed Next Step
                    <input
                      type="text"
                      value={sections.conversation.nextStep}
                      onChange={(e) =>
                        setSections({
                          ...sections,
                          conversation: { ...sections.conversation, nextStep: e.target.value },
                        })
                      }
                      className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                    />
                  </label>
                </Card>

                {/* 5. 30-Day Action Plan */}
                <Card className="space-y-3 p-5">
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">5. 30-Day Engagement Plan</h3>
                  <div className="space-y-3">
                    {sections.plan30Day.map((action, idx) => {
                      const checked = selectedActions.has(action.actionKey);
                      return (
                        <div key={action.actionKey} className="rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  setSelectedActions((prev) => {
                                    const next = new Set(prev);
                                    if (e.target.checked) next.add(action.actionKey);
                                    else next.delete(action.actionKey);
                                    return next;
                                  });
                                }}
                              />
                              <span>Day {action.day}</span>
                              {action.approvedTaskId && <Badge tone="green">Task created</Badge>}
                            </label>

                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <select
                                value={action.ownerId ?? ""}
                                onChange={(e) => {
                                  const next = [...sections.plan30Day];
                                  next[idx] = { ...action, ownerId: e.target.value || null };
                                  setSections({ ...sections, plan30Day: next });
                                }}
                                className="h-7 rounded border border-[var(--line)] bg-white px-2"
                              >
                                <option value="">Owner…</option>
                                {members.map((m) => (
                                  <option key={m.userId} value={m.userId}>
                                    {m.name || m.email}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="date"
                                value={action.dueAt.slice(0, 10)}
                                onChange={(e) => {
                                  const next = [...sections.plan30Day];
                                  next[idx] = {
                                    ...action,
                                    dueAt: new Date(`${e.target.value}T09:00:00.000Z`).toISOString(),
                                  };
                                  setSections({ ...sections, plan30Day: next });
                                }}
                                className="h-7 rounded border border-[var(--line)] bg-white px-2"
                              />
                            </div>
                          </div>

                          <input
                            type="text"
                            value={action.title}
                            onChange={(e) => {
                              const next = [...sections.plan30Day];
                              next[idx] = { ...action, title: e.target.value };
                              setSections({ ...sections, plan30Day: next });
                            }}
                            className="h-8 w-full rounded border border-[var(--line)] bg-white px-2.5 text-sm font-medium"
                          />
                          <div className="grid gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              value={action.objective}
                              onChange={(e) => {
                                const next = [...sections.plan30Day];
                                next[idx] = { ...action, objective: e.target.value };
                                setSections({ ...sections, plan30Day: next });
                              }}
                              placeholder="Objective"
                              className="h-8 rounded border border-[var(--line)] bg-white px-2.5 text-xs"
                            />
                            <input
                              type="text"
                              value={action.completionCondition}
                              onChange={(e) => {
                                const next = [...sections.plan30Day];
                                next[idx] = { ...action, completionCondition: e.target.value };
                                setSections({ ...sections, plan30Day: next });
                              }}
                              placeholder="Completion condition"
                              className="h-8 rounded border border-[var(--line)] bg-white px-2.5 text-xs"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>

                {/* Sourced Evidence Reference */}
                <Card className="space-y-2 p-4">
                  <h4 className="text-xs font-semibold text-[var(--foreground)]">
                    Accessible Account Evidence ({data.evidenceList.length})
                  </h4>
                  <div className="space-y-1.5 text-xs">
                    {data.evidenceList.map((ev) => (
                      <div key={ev.id} className="flex items-start justify-between gap-2 rounded border border-[var(--line)] p-2">
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] text-[var(--muted)]">{ev.id}</span>{" "}
                          <span className="font-medium text-[var(--foreground)]">{ev.title || ev.eventType}</span>
                          {ev.excerpt && <p className="mt-0.5 text-[var(--muted)]">{ev.excerpt}</p>}
                        </div>
                        <a
                          href={ev.url}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 text-[var(--brand-active)] hover:underline"
                        >
                          <ExternalLink size={12} />
                        </a>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            ) : null}
          </>
        )}

        <Modal
          open={regenModalOpen}
          onClose={() => setRegenModalOpen(false)}
          title="Confirm Plan Regeneration"
        >
          <div className="space-y-4 text-xs">
            <p className="text-[var(--muted)]">
              Regenerating creates a new revision and charges <strong>1 research unit</strong>. Your previous revisions
              (including any approved plan) remain saved in history.
            </p>
            {data?.staleReasons.length ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">
                <p className="font-semibold">Detected changes since last snapshot:</p>
                <ul className="mt-1 list-disc pl-4">
                  {data.staleReasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3 text-[var(--muted)]">
                No source changes detected; regenerating will refresh the AI draft with current context.
              </div>
            )}
            <label className="flex items-center gap-2 font-medium text-[var(--foreground)]">
              <input
                type="checkbox"
                checked={preserveEdits}
                onChange={(e) => setPreserveEdits(e.target.checked)}
              />
              Preserve my edited plan sections
            </label>
            <input
              type="text"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="Optional regeneration guidance..."
              className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm"
            />
            <div className="flex justify-end gap-2 border-t border-[var(--line)] pt-3">
              <Button variant="secondary" onClick={() => setRegenModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => void handleGenerate({ preserveUserEdits: preserveEdits })}
              >
                <RefreshCw size={13} /> {busy ? "Regenerating…" : "Confirm 1 unit & Regenerate"}
              </Button>
            </div>
          </div>
        </Modal>
      </div>
      )}
    </RequireCap>
  );
}
