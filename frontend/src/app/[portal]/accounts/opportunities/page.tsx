"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  RefreshCw,
  Search,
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
  detectPredictiveOpportunities,
  listPredictiveOpportunities,
  logPredictiveActivity,
  reviewPredictiveOpportunity,
  updatePredictiveEstimate,
  type PredictiveOpportunity,
  type PredictiveScoreBand,
  type PredictiveStage,
} from "@/lib/api/predictiveOpportunities";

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
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadOpportunities = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const [res, memRes, pbRes, mkRes] = await Promise.all([
        listPredictiveOpportunities(workspaceId, {
          scoreBand: bandFilter === "all" ? undefined : bandFilter,
          stage: stageFilter === "all" ? undefined : stageFilter,
        }),
        listMemberships(workspaceId).catch(() => ({ memberships: [] as MembershipRow[] })),
        listPlaybooks(workspaceId).catch(() => ({ playbooks: [] as PlaybookView[], activeTemplateKey: "infrastructure" })),
        listMarkets(workspaceId).catch(() => ({ markets: [] as MarketSummary[] })),
      ]);
      setOpps(res.opportunities);
      setMembers(memRes.memberships.filter((m) => !m.revokedAt));
      setPlaybooks(pbRes.playbooks.filter((p) => !p.archived));
      setMarketsList(mkRes.markets);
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
        playbookId: pb?.templateKey || selectedPlaybookKey || "infrastructure",
        primaryEventType: pb?.rules.primaryEventType || "new_facility",
        supportingEventTypes: pb?.rules.supportingEventTypes?.length
          ? pb.rules.supportingEventTypes
          : ["network_recruitment", "expansion", "infra_hiring"],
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
    decision: "accept" | "request_research" | "dismiss",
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
      await updatePredictiveEstimate(workspaceId, opp.id, {
        version: opp.version,
        estimateAmount: estAmount.trim() ? Number(estAmount) : null,
        estimateCurrency: estCurrency.trim() || "GBP",
        estimateBasis: estBasis.trim() || null,
        estimateLabel: estAmount.trim() ? estLabel : null,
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log activity");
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
              </div>
            }
          />

          {error ? <ErrorState message={error} /> : null}
          {notice ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
              {notice}
            </div>
          ) : null}

          {/* Filters */}
          <Card className="p-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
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
              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value as PredictiveStage | "all")}
                className="h-8 rounded-lg border border-[var(--line)] bg-white px-2.5"
              >
                <option value="all">All stages</option>
                <option value="open">Open</option>
                <option value="accepted">Accepted</option>
                <option value="research_requested">Research Requested</option>
                <option value="stale">Stale</option>
                <option value="dismissed">Dismissed</option>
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
            <div className="space-y-3">
              {opps.map((opp) => {
                const band = BAND_BADGE[opp.scoreBand];
                const st = STAGE_BADGE[opp.stage];
                const hasStale =
                  opp.stage === "stale" ||
                  opp.evidenceSummaries.some((e) => e.status !== "active" || e.stale !== 0);
                return (
                  <Card key={opp.id} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={band.tone}>
                            Score {opp.score}/100 · {band.label}
                          </Badge>
                          <Badge tone={st.tone}>{st.label}</Badge>
                          <span className="text-xs text-[var(--muted)]">
                            Playbook: {opp.playbookId} · Latest event {formatDate(opp.latestEventAt)}
                          </span>
                        </div>

                        <div>
                          <Link
                            href={`/accounts/detail?id=${encodeURIComponent(opp.accountId)}`}
                            className="text-base font-semibold text-[var(--foreground)] hover:underline"
                          >
                            {opp.accountName}
                          </Link>
                          <p className="mt-0.5 text-sm text-[var(--muted)]">{opp.rationale}</p>
                        </div>

                        {/* 4-Factor Breakdown */}
                        <div className="grid gap-2 rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/35 p-2.5 text-xs sm:grid-cols-4">
                          <div>
                            <strong className="text-[var(--foreground)]">Fit:</strong> {opp.factorBreakdown.fit}/30
                          </div>
                          <div>
                            <strong className="text-[var(--foreground)]">Evidence:</strong>{" "}
                            {opp.factorBreakdown.evidence}/30
                          </div>
                          <div>
                            <strong className="text-[var(--foreground)]">Recency:</strong>{" "}
                            {opp.factorBreakdown.recency}/25
                          </div>
                          <div>
                            <strong className="text-[var(--foreground)]">Source:</strong>{" "}
                            {opp.factorBreakdown.source}/15
                          </div>
                        </div>

                        {/* Evidence Sources */}
                        <div className="space-y-1 text-xs">
                          <p className="font-semibold text-[var(--foreground)]">Qualifying Sources</p>
                          {opp.evidenceSummaries.map((ev) => (
                            <div key={ev.evidenceId} className="flex flex-wrap items-center gap-2 text-[var(--muted)]">
                              <span className="rounded bg-[var(--chip-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--foreground)]">
                                {ev.eventType}
                              </span>
                              <a
                                href={ev.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-[var(--brand-active)] hover:underline"
                              >
                                {ev.title || ev.publisher || ev.url} <ExternalLink size={11} />
                              </a>
                              {ev.eventDate ? <span>({ev.eventDate.slice(0, 10)})</span> : null}
                              <span className="text-[11px]">[{ev.sourceKind}]</span>
                            </div>
                          ))}
                        </div>

                        {opp.unknowns.length > 0 || opp.contraryEvidence.length > 0 ? (
                          <div className="flex flex-wrap gap-4 text-xs text-[var(--muted)]">
                            {opp.unknowns.length > 0 ? (
                              <span>
                                <strong className="text-[var(--foreground)]">Unknowns:</strong>{" "}
                                {opp.unknowns.join("; ")}
                              </span>
                            ) : null}
                            {opp.contraryEvidence.length > 0 ? (
                              <span className="inline-flex items-center gap-1 text-amber-800">
                                <AlertTriangle size={12} /> Contrary: {opp.contraryEvidence.join("; ")}
                              </span>
                            ) : null}
                          </div>
                        ) : null}

                        {opp.estimate ? (
                          <p className="text-xs text-[var(--muted)]">
                            <strong className="text-[var(--foreground)]">
                              {opp.estimate.label === "confirmed" ? "Confirmed" : "Estimate"}:
                            </strong>{" "}
                            {opp.estimate.currency} {opp.estimate.amount.toLocaleString()} ({opp.estimate.basis})
                            {opp.estimate.buyingWindow ? ` · Window: ${opp.estimate.buyingWindow}` : ""}
                          </p>
                        ) : null}

                        {editingEstimateId === opp.id ? (
                          <div className="mt-2 grid gap-2 rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/30 p-2.5 text-xs sm:grid-cols-5">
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
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        {opp.stage !== "accepted" && opp.stage !== "dismissed" ? (
                          <>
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
                          </>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {(["meeting", "buyer_confirmation", "won", "lost"] as const).map((k) => (
                              <Button
                                key={k}
                                variant="secondary"
                                className="px-2 py-1 text-[11px] capitalize"
                                onClick={() => void handleActivity(opp, k)}
                              >
                                + {k.replace("_", " ")}
                              </Button>
                            ))}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (editingEstimateId === opp.id) {
                              setEditingEstimateId(null);
                            } else {
                              setEditingEstimateId(opp.id);
                              setEstAmount(opp.estimate ? String(opp.estimate.amount) : "");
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
