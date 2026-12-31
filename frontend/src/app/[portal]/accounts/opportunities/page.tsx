"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Info,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingState } from "@/components/common/LoadingState";
import { RequireCap } from "@/components/common/RequireCap";
import { PageHeader } from "@/components/layout/PageHeader";
import { PortalLink as Link } from "@/components/layout/PortalLink";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useWorkspace } from "@/hooks/useWorkspace";
import { formatDate } from "@/lib/utils/dates";
import { listMemberships, type MembershipRow } from "@/lib/api/memberships";
import { listMarkets, getMarketAccounts, type MarketSummary } from "@/lib/api/markets";
import { listPlaybooks, type PlaybookView } from "@/lib/api/playbooks";
import {
  deletePredictiveOpportunity,
  detectPredictiveOpportunities,
  listPredictiveOpportunities,
  logPredictiveActivity,
  recomputePredictiveOpportunities,
  reviewPredictiveOpportunity,
  updatePredictiveEstimate,
  type PredictiveOpportunity,
  type PredictiveScoreBand,
  type PredictiveStage,
} from "@/lib/api/predictiveOpportunities";
import { getWorkerSettings, updateWorkerSettings } from "@/lib/api/settings";

const BAND_BADGE: Record<PredictiveScoreBand, { tone: "green" | "amber" | "default"; label: string }> = {
  high: { tone: "green", label: "High (75–100)" },
  standard: { tone: "amber", label: "Standard (50–74)" },
  low: { tone: "default", label: "Low (0–49)" },
};

const STAGE_BADGE: Record<PredictiveStage, { tone: "blue" | "green" | "amber" | "default"; label: string }> = {
  open: { tone: "blue", label: "Open" },
  accepted: { tone: "green", label: "Accepted" },
  research_requested: { tone: "amber", label: "Research Requested" },
  stale: { tone: "amber", label: "Stale — Review" },
  dismissed: { tone: "default", label: "Dismissed" },
};

export default function PredictiveOpportunitiesPage() {
  const { workspaceId, loading: wsLoading } = useWorkspace();
  const [opps, setOpps] = useState<PredictiveOpportunity[]>([]);
  const [members, setMembers] = useState<MembershipRow[]>([]);
  const [playbooks, setPlaybooks] = useState<PlaybookView[]>([]);
  const [marketsList, setMarketsList] = useState<MarketSummary[]>([]);
  const [selectedPlaybookKey, setSelectedPlaybookKey] = useState<string>("infrastructure");
  const [selectedMarketId, setSelectedMarketId] = useState<string>("");
  const [selectedOwners, setSelectedOwners] = useState<Record<string, string>>({});
  const [editingEstimateId, setEditingEstimateId] = useState<string | null>(null);
  const [estAmount, setEstAmount] = useState("");
  const [estCurrency, setEstCurrency] = useState("GBP");
  const [estBasis, setEstBasis] = useState("");
  const [estLabel, setEstLabel] = useState<"estimate" | "confirmed">("estimate");
  const [estWindow, setEstWindow] = useState("");
  const [bandFilter, setBandFilter] = useState<PredictiveScoreBand | "all">("all");
  const [stageFilter, setStageFilter] = useState<PredictiveStage | "all">("all");
  const [loading, setLoading] = useState(true);
  const [detecting, setDetecting] = useState(false);
  const [recomputing, setRecomputing] = useState(false);
  const [autoRecompute, setAutoRecompute] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadOpportunities = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const [res, memRes, pbRes, mkRes, wkRes] = await Promise.all([
        listPredictiveOpportunities(workspaceId, {
          scoreBand: bandFilter === "all" ? undefined : bandFilter,
          stage: stageFilter === "all" ? undefined : stageFilter,
        }),
        listMemberships(workspaceId).catch(() => ({ memberships: [] as MembershipRow[] })),
        listPlaybooks(workspaceId).catch(() => ({ playbooks: [] as PlaybookView[], activeTemplateKey: "infrastructure" })),
        listMarkets(workspaceId).catch(() => ({ markets: [] as MarketSummary[] })),
        getWorkerSettings(workspaceId).catch(() => ({ opportunityAutoRecompute: true, supplierAutoReminders: true })),
      ]);
      setOpps(res.opportunities);
      setMembers(memRes.memberships.filter((m) => !m.revokedAt));
      setPlaybooks(pbRes.playbooks.filter((p) => !p.archived));
      setMarketsList(mkRes.markets);
      setAutoRecompute(wkRes.opportunityAutoRecompute);
      setSelectedMarketId((cur) => cur || mkRes.markets[0]?.id || "");
      setSelectedPlaybookKey((cur) => cur || pbRes.activeTemplateKey || "infrastructure");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load opportunities");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, bandFilter, stageFilter]);

  useEffect(() => {
    void loadOpportunities();
  }, [loadOpportunities]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  async function handleDetect() {
    if (!workspaceId) return;
    setDetecting(true);
    setError(null);
    setNotice(null);
    try {
      const key = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
      const pb = playbooks.find((p) => p.templateKey === selectedPlaybookKey);
      let marketIndustries: string[] | undefined;
      let marketSizes: string[] | undefined;
      if (selectedMarketId) {
        const mDetail = await getMarketAccounts(workspaceId, selectedMarketId, { page: 1, pageSize: 1 }).catch(
          () => null,
        );
        if (mDetail) {
          marketIndustries = mDetail.market.reviewedCriteria.industries;
          marketSizes = mDetail.market.reviewedCriteria.sizeBands;
        }
      }
      const res = await detectPredictiveOpportunities(workspaceId, key, {
        offerId: selectedMarketId || "default",
        marketId: selectedMarketId || null,
        playbookId: pb?.templateKey || selectedPlaybookKey || "infrastructure",
        primaryEventType: pb?.rules.primaryEventType || "new_facility",
        supportingEventTypes: Array.from(
          new Set([
            ...(pb?.rules.supportingEventTypes?.length
              ? pb.rules.supportingEventTypes
              : ["network_recruitment", "expansion", "infra_hiring", "web_signal"]),
            "contract_award",
            "migration_vacancy",
            "replacement_notice",
          ]),
        ),
        targetIndustries:
          marketIndustries?.length ? marketIndustries : pb?.rules.industries?.length ? pb.rules.industries : undefined,
        targetSizeBands: marketSizes?.length ? marketSizes : undefined,
      });
      setNotice(
        `Detection complete: ${res.createdCount} new, ${res.updatedCount} updated, ${res.staledCount} marked stale.`,
      );
      await loadOpportunities();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Detection run failed");
    } finally {
      setDetecting(false);
    }
  }

  async function handleReview(
    opp: PredictiveOpportunity,
    decision: "accept" | "request_research" | "dismiss" | "reopen",
  ) {
    if (!workspaceId) return;
    let reason: string | undefined;
    if (decision === "dismiss") {
      const input = typeof window !== "undefined" ? window.prompt("Dismissal reason (required):") : "";
      if (!input || !input.trim()) return;
      reason = input.trim();
    }
    setError(null);
    try {
      const key = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
      const ownerId = selectedOwners[opp.id] || opp.ownerId || undefined;
      await reviewPredictiveOpportunity(
        workspaceId,
        opp.id,
        { decision, reason, ownerId, version: opp.version },
        key,
      );
      setNotice(`Opportunity "${opp.accountName}" updated (${decision}).`);
      await loadOpportunities();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not review opportunity");
    }
  }

  async function handleSaveEstimate(opp: PredictiveOpportunity) {
    if (!workspaceId) return;
    setError(null);
    try {
      const hasAmount = estAmount.trim().length > 0;
      const hasWindow = estWindow.trim().length > 0;
      await updatePredictiveEstimate(workspaceId, opp.id, {
        version: opp.version,
        estimateAmount: hasAmount ? Number(estAmount) : null,
        estimateCurrency: estCurrency.trim() || "GBP",
        estimateBasis: estBasis.trim() || null,
        estimateLabel: hasAmount || hasWindow ? estLabel : null,
        buyingWindow: estWindow.trim() || null,
      });
      setEditingEstimateId(null);
      setNotice(`Saved estimate for ${opp.accountName}.`);
      await loadOpportunities();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save estimate");
    }
  }

  async function handleActivity(opp: PredictiveOpportunity, kind: "meeting" | "buyer_confirmation" | "won" | "lost") {
    if (!workspaceId) return;
    const note = typeof window !== "undefined" ? window.prompt(`Optional note for ${kind}:`) ?? undefined : undefined;
    try {
      await logPredictiveActivity(workspaceId, opp.id, { kind, note });
      setNotice(`Logged ${kind} activity for ${opp.accountName}.`);
      await loadOpportunities();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log activity");
    }
  }

  async function handleDelete(opp: PredictiveOpportunity) {
    if (!workspaceId) return;
    if (!window.confirm(`Delete opportunity for "${opp.accountName}"?`)) return;
    try {
      await deletePredictiveOpportunity(workspaceId, opp.id);
      await loadOpportunities();
      setNotice(`Deleted opportunity for ${opp.accountName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete opportunity");
    }
  }

  if (wsLoading || loading) return <LoadingState />;

  return (
    <RequireCap cap="view_accounts">
      {() => (
        <div className="space-y-6">
          <PageHeader
            title="Predictive Opportunity Engine"
            description="Priority-ranked potential projects backed by at least two independent original sources within 90 days."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {marketsList.length > 0 ? (
                  <select
                    value={selectedMarketId}
                    onChange={(e) => setSelectedMarketId(e.target.value)}
                    className="h-9 max-w-[200px] rounded-lg border border-[var(--line)] bg-white px-2.5 text-xs"
                    aria-label="Target market offer"
                  >
                    <option value="">Default Offer Criteria</option>
                    {marketsList.map((m) => (
                      <option key={m.id} value={m.id}>
                        Offer: {m.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                {playbooks.length > 0 ? (
                  <select
                    value={selectedPlaybookKey}
                    onChange={(e) => setSelectedPlaybookKey(e.target.value)}
                    className="h-9 max-w-[180px] rounded-lg border border-[var(--line)] bg-white px-2.5 text-xs"
                    aria-label="Playbook"
                  >
                    {playbooks.map((p) => (
                      <option key={p.id} value={p.templateKey}>
                        Playbook: {p.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                <Button variant="primary" onClick={() => void handleDetect()} disabled={detecting}>
                  <RefreshCw size={14} className={detecting ? "animate-spin" : ""} />
                  {detecting ? "Evaluating…" : "Run Detection"}
                </Button>
                <Button
                  variant="secondary"
                  disabled={recomputing}
                  onClick={async () => {
                    if (!workspaceId) return;
                    setRecomputing(true);
                    setError(null);
                    try {
                      await recomputePredictiveOpportunities(workspaceId);
                      setNotice("Recomputed all workspace opportunities.");
                      await loadOpportunities();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Recompute failed");
                    } finally {
                      setRecomputing(false);
                    }
                  }}
                >
                  {recomputing ? "Recomputing…" : "Recompute All"}
                </Button>
                <select
                  aria-label="Daily opportunity recompute schedule"
                  title="Background worker daily recompute"
                  value={autoRecompute ? "auto" : "manual"}
                  onChange={async (e) => {
                    if (!workspaceId) return;
                    const enabled = e.target.value === "auto";
                    try {
                      const saved = await updateWorkerSettings(workspaceId, {
                        opportunityAutoRecompute: enabled,
                      });
                      setAutoRecompute(saved.opportunityAutoRecompute);
                      setNotice(
                        saved.opportunityAutoRecompute
                          ? "Daily background recompute enabled."
                          : "Daily background recompute paused (manual only).",
                      );
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not update worker setting");
                    }
                  }}
                  className="h-9 rounded-lg border border-[var(--line)] bg-white px-2.5 text-xs"
                >
                  <option value="auto">Daily Recompute: Auto</option>
                  <option value="manual">Daily Recompute: Manual</option>
                </select>
              </div>
            }
          />

          {error ? <ErrorState message={error} /> : null}
          {notice ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
              {notice}
            </div>
          ) : null}

          <div className="rounded-[12px] border border-[var(--line)] bg-[var(--soft)] px-4 py-3 text-xs text-[var(--muted)]">
            <div className="flex items-start gap-2.5">
              <Info size={16} className="mt-0.5 shrink-0 text-[var(--brand-active)]" aria-hidden />
              <div className="space-y-1">
                <p className="font-semibold text-[var(--foreground)]">How Predictive Opportunity Engine is used</p>
                <p>
                  Select a <strong>Market Map</strong> and <strong>Playbook</strong> and click <strong>Detect</strong>{" "}
                  to spot accounts showing at least two independent buying signals within 90 days, ranked by fit,
                  evidence, recency, and source quality. Once detected, new evidence from <strong>Research</strong> or{" "}
                  <strong>Monitors</strong> automatically recomputes scores. Accept an opportunity to assign a seller,
                  open its <strong>Buying Committee</strong>, or build a 30-day plan in <strong>AI Sales Strategist</strong>.
                </p>
              </div>
            </div>
          </div>

          {/* Filters */}
          <Card className="space-y-3 p-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--line)] pb-3">
              {(
                [
                  { key: "all", label: "All stages" },
                  { key: "open", label: "Open" },
                  { key: "accepted", label: "Accepted" },
                  { key: "research_requested", label: "Research Requested" },
                  { key: "stale", label: "Stale" },
                  { key: "dismissed", label: "Dismissed" },
                ] as const
              ).map((t) => {
                const active = stageFilter === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setStageFilter(t.key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-[var(--navy)] text-white"
                        : "border border-[var(--line)] bg-white text-[var(--muted)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={bandFilter}
                onChange={(e) => setBandFilter(e.target.value as PredictiveScoreBand | "all")}
                className="h-8 rounded-lg border border-[var(--line)] bg-white px-2.5"
              >
                <option value="all">All score bands</option>
                <option value="high">High (75–100)</option>
                <option value="standard">Standard (50–74)</option>
                <option value="low">Low (0–49)</option>
              </select>
              <span className="ml-auto text-[var(--muted)]">
                Score represents priority (Fit 30 + Evidence 30 + Recency 25 + Source 15), not purchase probability.
              </span>
            </div>
          </Card>

          {opps.length === 0 ? (
            <Card>
              <div className="py-10 text-center">
                <Search size={26} className="mx-auto text-[var(--muted)]" />
                <p className="mt-2 text-sm font-semibold text-[var(--foreground)]">No qualifying opportunities yet</p>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Click <strong>Run Detection</strong> to evaluate accounts with 2+ independent qualifying events in the last 90 days.
                </p>
              </div>
            </Card>
          ) : (
            <div className="space-y-4">
              {opps.map((opp) => {
                const band = BAND_BADGE[opp.scoreBand];
                const st = STAGE_BADGE[opp.stage];
                const playbookName =
                  playbooks.find((p) => p.templateKey === opp.playbookId)?.name ??
                  opp.playbookId.replace(/^custom_/, "").replace(/_/g, " ");
                const offerName =
                  marketsList.find((m) => m.id === opp.offerId)?.name ??
                  (opp.offerId === "default" ? "Default Offer" : opp.offerId);
                const ownerDisplay =
                  opp.ownerName ??
                  members.find((m) => m.userId === opp.ownerId)?.name ??
                  opp.ownerId;
                const hasStale =
                  opp.stage === "stale" ||
                  opp.evidenceSummaries.some((e) => e.status !== "active" || e.stale !== 0);
                return (
                  <Card key={opp.id} className="space-y-4 p-5">
                    {/* Card Header */}
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-3.5">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={band.tone}>
                            Score {opp.score}/100 · {band.label}
                          </Badge>
                          <Badge tone={st.tone}>{st.label}</Badge>
                          <span className="text-xs text-[var(--muted)]">
                            {offerName} · {playbookName} · Latest event {formatDate(opp.latestEventAt)} · As of{" "}
                            {formatDate(opp.asOfTime)}
                            {ownerDisplay ? ` · Owner: ${ownerDisplay}` : ""}
                          </span>
                        </div>
                        <div>
                          <Link
                            href={`/accounts/detail?id=${encodeURIComponent(opp.accountId)}`}
                            className="text-lg font-semibold text-[var(--foreground)] hover:underline"
                          >
                            {opp.accountName}
                          </Link>
                          <p className="mt-0.5 text-sm text-[var(--muted)]">{opp.rationale}</p>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        {opp.stage !== "accepted" && opp.stage !== "dismissed" ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {members.length > 0 ? (
                              <select
                                value={selectedOwners[opp.id] ?? opp.ownerId ?? ""}
                                onChange={(e) =>
                                  setSelectedOwners((prev) => ({ ...prev, [opp.id]: e.target.value }))
                                }
                                className="h-8 rounded-md border border-[var(--line)] bg-white px-2 text-xs"
                                aria-label="Assign seller"
                              >
                                <option value="">Assign seller…</option>
                                {members.map((m) => (
                                  <option key={m.userId} value={m.userId}>
                                    {m.name || m.email}
                                  </option>
                                ))}
                              </select>
                            ) : null}
                            <Link href={`/accounts/opportunities/committee?opportunityId=${encodeURIComponent(opp.id)}`}>
                              <Button variant="secondary" className="px-2.5 py-1.5 text-xs">
                                Buying Committee
                              </Button>
                            </Link>
                            <Button
                              variant="primary"
                              className="px-2.5 py-1.5 text-xs"
                              disabled={hasStale}
                              onClick={() => void handleReview(opp, "accept")}
                            >
                              <Check size={13} /> Accept &amp; Assign
                            </Button>
                            <Button
                              variant="secondary"
                              className="px-2.5 py-1.5 text-xs"
                              onClick={() => void handleReview(opp, "request_research")}
                            >
                              <Search size={13} /> Request Research
                            </Button>
                            <Button
                              variant="secondary"
                              className="px-2.5 py-1.5 text-xs"
                              onClick={() => void handleReview(opp, "dismiss")}
                            >
                              <X size={13} /> Dismiss
                            </Button>
                          </div>
                        ) : opp.stage === "accepted" ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link href={`/accounts/opportunities/plan?opportunityId=${encodeURIComponent(opp.id)}`}>
                              <Button variant="primary" className="px-3 py-1.5 text-xs">
                                30-Day Sales Plan
                              </Button>
                            </Link>
                            <Link href={`/accounts/opportunities/committee?opportunityId=${encodeURIComponent(opp.id)}`}>
                              <Button variant="secondary" className="px-2.5 py-1.5 text-xs">
                                Buying Committee
                              </Button>
                            </Link>
                            {(["meeting", "buyer_confirmation", "won", "lost"] as const).map((k) => (
                              <Button
                                key={k}
                                variant="secondary"
                                className="px-2.5 py-1.5 text-xs capitalize"
                                onClick={() => void handleActivity(opp, k)}
                              >
                                + {k.replace("_", " ")}
                              </Button>
                            ))}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              variant="secondary"
                              className="px-2.5 py-1.5 text-xs"
                              onClick={() => void handleReview(opp, "reopen")}
                            >
                              <RotateCcw size={13} /> Reopen
                            </Button>
                            <Button
                              variant="secondary"
                              className="px-2.5 py-1.5 text-xs text-red-600"
                              onClick={() => void handleDelete(opp)}
                              aria-label={`Delete ${opp.accountName}`}
                            >
                              <Trash2 size={13} /> Delete
                            </Button>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (editingEstimateId === opp.id) {
                              setEditingEstimateId(null);
                            } else {
                              setEditingEstimateId(opp.id);
                              setEstAmount(opp.estimate?.amount !== null && opp.estimate?.amount !== undefined ? String(opp.estimate.amount) : "");
                              setEstCurrency(opp.estimate?.currency ?? "GBP");
                              setEstBasis(opp.estimate?.basis ?? "");
                              setEstLabel((opp.estimate?.label as "estimate" | "confirmed") ?? "estimate");
                              setEstWindow(opp.estimate?.buyingWindow ?? "");
                            }
                          }}
                          className="text-[11px] font-medium text-[var(--brand-active)] hover:underline"
                        >
                          {editingEstimateId === opp.id ? "Close estimate" : "Set estimate / buying window"}
                        </button>
                      </div>
                    </div>

                    {/* 4-Factor Breakdown */}
                    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                      <div className="rounded-lg border border-[var(--line)] bg-[#fafaf8] px-3 py-2">
                        <span className="text-[11px] text-[var(--muted)]">Fit</span>
                        <div className="font-semibold text-[var(--foreground)]">{opp.factorBreakdown.fit} / 30</div>
                      </div>
                      <div className="rounded-lg border border-[var(--line)] bg-[#fafaf8] px-3 py-2">
                        <span className="text-[11px] text-[var(--muted)]">Evidence</span>
                        <div className="font-semibold text-[var(--foreground)]">
                          {opp.factorBreakdown.evidence} / 30
                        </div>
                      </div>
                      <div className="rounded-lg border border-[var(--line)] bg-[#fafaf8] px-3 py-2">
                        <span className="text-[11px] text-[var(--muted)]">Recency</span>
                        <div className="font-semibold text-[var(--foreground)]">
                          {opp.factorBreakdown.recency} / 25
                        </div>
                      </div>
                      <div className="rounded-lg border border-[var(--line)] bg-[#fafaf8] px-3 py-2">
                        <span className="text-[11px] text-[var(--muted)]">Source</span>
                        <div className="font-semibold text-[var(--foreground)]">{opp.factorBreakdown.source} / 15</div>
                      </div>
                    </div>

                    {/* Evidence Sources */}
                    <div className="space-y-1.5 text-xs">
                      <p className="font-semibold text-[var(--foreground)]">Qualifying Sources</p>
                      <div className="space-y-1.5">
                        {opp.evidenceSummaries.map((ev) => (
                          <div
                            key={ev.evidenceId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)]/70 bg-[#fafaf8] px-3 py-2"
                          >
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                              <span className="rounded border border-[var(--line)] bg-white px-2 py-0.5 text-[11px] font-medium capitalize text-[var(--foreground)]">
                                {ev.eventType.replace(/_/g, " ")}
                              </span>
                              <a
                                href={ev.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-[var(--brand-active)] hover:underline"
                              >
                                {ev.title || ev.publisher || ev.url} <ExternalLink size={11} />
                              </a>
                            </div>
                            <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--muted)]">
                              {ev.eventDate ? <span>{ev.eventDate.slice(0, 10)}</span> : null}
                              <span className="capitalize">{ev.sourceKind.replace(/_/g, " ")}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {opp.unknowns.length > 0 || opp.contraryEvidence.length > 0 ? (
                      <div className="flex flex-wrap gap-4 text-xs text-[var(--muted)]">
                        {opp.unknowns.length > 0 ? (
                          <span>
                            <strong className="text-[var(--foreground)]">Unknowns:</strong> {opp.unknowns.join("; ")}
                          </span>
                        ) : null}
                        {opp.contraryEvidence.length > 0 ? (
                          <span className="inline-flex items-center gap-1 text-amber-800">
                            <AlertTriangle size={12} /> Contrary: {opp.contraryEvidence.join("; ")}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {opp.nextStep ? (
                      <p className="text-xs text-[var(--muted)]">
                        <strong className="text-[var(--foreground)]">Next step:</strong> {opp.nextStep}
                      </p>
                    ) : null}

                    {opp.estimate ? (
                      <p className="text-xs text-[var(--muted)]">
                        <strong className="text-[var(--foreground)]">
                          {opp.estimate.label === "confirmed" ? "Confirmed" : "Estimate"}:
                        </strong>{" "}
                        {opp.estimate.amount !== null
                          ? `${opp.estimate.currency} ${opp.estimate.amount.toLocaleString()} `
                          : ""}
                        ({opp.estimate.basis})
                        {opp.estimate.buyingWindow ? ` · Window: ${opp.estimate.buyingWindow}` : ""}
                      </p>
                    ) : null}

                    {(opp.activities?.length || opp.revisions?.length) ? (
                      <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--muted)]">
                        {opp.revisions?.length ? (
                          <span>
                            <strong className="text-[var(--foreground)]">Revisions:</strong> {opp.revisions.length} (latest{" "}
                            {formatDate(opp.revisions[0]!.computedAt)})
                          </span>
                        ) : null}
                        {opp.activities?.length ? (
                          <span>
                            <strong className="text-[var(--foreground)]">Recent activity:</strong>{" "}
                            {opp.activities
                              .slice(0, 3)
                              .map((a) => `${a.kind.replace(/_/g, " ")}${a.note ? ` (${a.note})` : ""}`)
                              .join(" · ")}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {editingEstimateId === opp.id ? (
                      <div className="grid gap-2 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-2.5 text-xs sm:grid-cols-5">
                        <input
                          type="number"
                          value={estAmount}
                          onChange={(e) => setEstAmount(e.target.value)}
                          placeholder="Amount"
                          className="h-8 rounded border border-[var(--line)] bg-white px-2"
                        />
                        <input
                          type="text"
                          value={estCurrency}
                          onChange={(e) => setEstCurrency(e.target.value)}
                          placeholder="GBP"
                          className="h-8 rounded border border-[var(--line)] bg-white px-2"
                        />
                        <input
                          type="text"
                          value={estBasis}
                          onChange={(e) => setEstBasis(e.target.value)}
                          placeholder="Basis (required)"
                          className="h-8 rounded border border-[var(--line)] bg-white px-2"
                        />
                        <select
                          value={estLabel}
                          onChange={(e) => setEstLabel(e.target.value as "estimate" | "confirmed")}
                          className="h-8 rounded border border-[var(--line)] bg-white px-2"
                        >
                          <option value="estimate">Estimate</option>
                          <option value="confirmed">Confirmed</option>
                        </select>
                        <div className="flex gap-1">
                          <input
                            type="text"
                            value={estWindow}
                            onChange={(e) => setEstWindow(e.target.value)}
                            placeholder="Window (e.g. Q1)"
                            className="h-8 min-w-0 flex-1 rounded border border-[var(--line)] bg-white px-2"
                          />
                          <Button
                            variant="primary"
                            className="px-2 py-1 text-xs"
                            onClick={() => void handleSaveEstimate(opp)}
                          >
                            Save
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
    </RequireCap>
  );
}
