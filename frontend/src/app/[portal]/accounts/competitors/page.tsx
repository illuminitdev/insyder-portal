"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Bell,
  BookmarkPlus,
  Check,
  ExternalLink,
  History,
  Info,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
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
import { getWorkerSettings, updateWorkerSettings } from "@/lib/api/settings";
import {
  acknowledgeSupplierReminder,
  addSupplierAccountToMarket,
  createCompetitor,
  createSupplierEvent,
  deleteCompetitor,
  deleteSupplierAccountGroup,
  deleteSupplierEvent,
  deliverSupplierReminders,
  discoverSupplierSignals,
  listSupplierEvents,
  updateCompetitor,
  updateSupplierEvent,
  type SupplierDateConfidence,
  type SupplierDateType,
  type SupplierEventsResponse,
  type SupplierEvidenceType,
  type SupplierMentionKind,
  type SupplierStatus,
} from "@/lib/api/competitors";

const STATUS_BADGE: Record<SupplierStatus, { tone: "green" | "blue" | "amber" | "default"; label: string }> = {
  confirmed_use: { tone: "green", label: "Confirmed use" },
  possible_use: { tone: "blue", label: "Possible use" },
  historical_use: { tone: "amber", label: "Historical" },
  rejected: { tone: "default", label: "Rejected" },
};

const CONFIDENCE_BADGE: Record<SupplierDateConfidence, { tone: "green" | "amber" | "default"; label: string }> = {
  verified: { tone: "green", label: "Verified date" },
  estimated: { tone: "amber", label: "Estimated" },
  disputed: { tone: "amber", label: "Disputed" },
  unknown: { tone: "default", label: "Unknown date" },
};

export default function CompetitorsPage() {
  const { workspaceId, loading: wsLoading } = useWorkspace();

  const [data, setData] = useState<SupplierEventsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [autoReminders, setAutoReminders] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [filterCompId, setFilterCompId] = useState("");
  const [filterProduct, setFilterProduct] = useState("");
  const [filterGeo, setFilterGeo] = useState("");
  const [filterOwnerId, setFilterOwnerId] = useState("");
  const [filterWindow, setFilterWindow] = useState<number | undefined>(undefined);
  const [members, setMembers] = useState<MembershipRow[]>([]);

  // Create Competitor form
  const [compName, setCompName] = useState("");
  const [compAliases, setCompAliases] = useState("");
  const [compProducts, setCompProducts] = useState("");
  const [compOffers, setCompOffers] = useState("");

  // Add alias quick form
  const [aliasInput, setAliasInput] = useState<Record<string, string>>({});

  // Add Evidence form
  const [evCompId, setEvCompId] = useState("");
  const [evAccId, setEvAccId] = useState("");
  const [evProduct, setEvProduct] = useState("");
  const [evType, setEvType] = useState<SupplierEvidenceType>("contract_award");
  const [evStatus, setEvStatus] = useState<SupplierStatus>("confirmed_use");
  const [evDateType, setEvDateType] = useState<SupplierDateType>("end_date");
  const [evDate, setEvDate] = useState("");
  const [evDateConf, setEvDateConf] = useState<SupplierDateConfidence>("verified");
  const [evExtensionClause, setEvExtensionClause] = useState("");
  const [evMentionKind, setEvMentionKind] = useState<SupplierMentionKind | "">("");
  const [evSourceUrl, setEvSourceUrl] = useState("");
  const [evExcerpt, setEvExcerpt] = useState("");

  // Add to segment dropdown state per row
  const [segmentChoice, setSegmentChoice] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [res, memRes, wkRes] = await Promise.all([
        listSupplierEvents(workspaceId, {
          competitorId: filterCompId || undefined,
          product: filterProduct.trim() || undefined,
          geography: filterGeo || undefined,
          ownerId: filterOwnerId || undefined,
          windowDays: filterWindow,
        }),
        listMemberships(workspaceId).catch(() => ({ memberships: [] as MembershipRow[] })),
        getWorkerSettings(workspaceId).catch(() => ({ opportunityAutoRecompute: true, supplierAutoReminders: true })),
      ]);
      setData(res);
      setMembers(memRes.memberships.filter((m) => !m.revokedAt));
      setAutoReminders(wkRes.supplierAutoReminders);
      setError(null);
      if (!evCompId && res.competitors[0]) setEvCompId(res.competitors[0].id);
      if (!evAccId && res.accounts[0]) setEvAccId(res.accounts[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load competitor intelligence");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, filterCompId, filterProduct, filterGeo, filterOwnerId, filterWindow, evCompId, evAccId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreateCompetitor(e: React.FormEvent) {
    e.preventDefault();
    if (!workspaceId || !compName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await createCompetitor(workspaceId, {
        name: compName.trim(),
        aliases: compAliases
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        products: compProducts
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        relatedOffers: compOffers
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setCompName("");
      setCompAliases("");
      setCompProducts("");
      setCompOffers("");
      setNotice("Added competitor to watchlist.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add competitor");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAlias(competitorId: string) {
    const alias = (aliasInput[competitorId] ?? "").trim();
    if (!workspaceId || !alias) return;
    setBusy(true);
    setError(null);
    try {
      await updateCompetitor(workspaceId, competitorId, { addAlias: alias });
      setAliasInput((prev) => ({ ...prev, [competitorId]: "" }));
      setNotice(`Added alias "${alias}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add alias");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateEvidence(e: React.FormEvent) {
    e.preventDefault();
    if (!workspaceId || !evCompId || !evAccId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createSupplierEvent(workspaceId, {
        competitorId: evCompId,
        accountId: evAccId,
        product: evProduct.trim() || null,
        evidenceType: evType,
        status: evStatus,
        dateType: evDateType,
        effectiveDate: evDate || null,
        dateConfidence: evDateConf,
        extensionClause: evExtensionClause.trim() || null,
        mentionKind: evMentionKind || null,
        sourceUrl: evSourceUrl.trim() || null,
        sourceExcerpt: evExcerpt.trim() || null,
      });
      setData(res);
      setEvProduct("");
      setEvDate("");
      setEvExtensionClause("");
      setEvMentionKind("");
      setEvSourceUrl("");
      setEvExcerpt("");
      setNotice("Recorded supplier evidence.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record supplier evidence");
    } finally {
      setBusy(false);
    }
  }

  async function handleDiscoverExa() {
    if (!workspaceId || !evCompId || !evAccId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await discoverSupplierSignals(workspaceId, evCompId, evAccId);
      setData(res);
      setNotice(`Exa discovered ${res.discoveredCount ?? 0} supplier signal(s) as Possible use.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not discover supplier signals");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateRecord(
    recordId: string,
    version: number,
    patch: Parameters<typeof updateSupplierEvent>[2],
    msg: string,
  ) {
    if (!workspaceId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await updateSupplierEvent(workspaceId, recordId, { version, ...patch });
      setData(res);
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update supplier record");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddToSegment(recordId: string) {
    const marketId = segmentChoice[recordId] ?? data?.markets[0]?.id;
    if (!workspaceId || !marketId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await addSupplierAccountToMarket(workspaceId, recordId, marketId);
      setNotice(`Added ${res.accountName} to "${res.marketName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add account to segment");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteCompetitor(competitorId: string, name: string) {
    if (!workspaceId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await deleteCompetitor(workspaceId, competitorId);
      setData(res);
      if (filterCompId === competitorId) setFilterCompId("");
      if (evCompId === competitorId) setEvCompId(res.competitors[0]?.id ?? "");
      setNotice(`Deleted competitor "${name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete competitor");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteEvidence(recordId: string) {
    if (!workspaceId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await deleteSupplierEvent(workspaceId, recordId);
      setData(res);
      setNotice("Deleted evidence item.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete evidence item");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAccountGroup(competitorId: string, accountId: string, accountName: string) {
    if (!workspaceId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await deleteSupplierAccountGroup(workspaceId, competitorId, accountId);
      setData(res);
      setNotice(`Deleted all supplier signals for ${accountName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete supplier signals");
    } finally {
      setBusy(false);
    }
  }

  return (
    <RequireCap cap="view_accounts">
      {() => (
        <div className="space-y-6">
          <PageHeader
            title="Competitor Displacement Intelligence"
            description="Track incumbent suppliers, verify contract end dates vs. confirmed renewals, and spot credible replacement openings."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Supplier reminder schedule"
                  title="Background worker daily reminder delivery"
                  value={autoReminders ? "auto" : "paused"}
                  disabled={busy}
                  onChange={async (e) => {
                    if (!workspaceId) return;
                    const enabled = e.target.value === "auto";
                    setBusy(true);
                    setError(null);
                    try {
                      const saved = await updateWorkerSettings(workspaceId, {
                        supplierAutoReminders: enabled,
                      });
                      setAutoReminders(saved.supplierAutoReminders);
                      setNotice(
                        saved.supplierAutoReminders
                          ? "Daily supplier reminders enabled."
                          : "Daily supplier reminders paused.",
                      );
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not update reminder setting");
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="h-9 rounded-lg border border-[var(--line)] bg-white px-2.5 text-xs"
                >
                  <option value="auto">Reminders: Auto</option>
                  <option value="paused">Reminders: Paused</option>
                </select>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={async () => {
                    if (!workspaceId) return;
                    setBusy(true);
                    setError(null);
                    try {
                      const res = await deliverSupplierReminders(workspaceId);
                      setNotice(`Checked ${res.checked} due reminder(s): ${res.sent} sent, ${res.cancelled} cancelled.`);
                      await load();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not check reminders");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Bell size={14} /> Check Reminders
                </Button>
              </div>
            }
          />

          {notice && (
            <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)} className="font-medium underline">
                Dismiss
              </button>
            </div>
          )}

          {error && <ErrorState message={error} />}

          <div className="rounded-[12px] border border-[var(--line)] bg-[var(--soft)] px-4 py-3 text-xs text-[var(--muted)]">
            <div className="flex items-start gap-2.5">
              <Info size={16} className="mt-0.5 shrink-0 text-[var(--brand-active)]" aria-hidden />
              <div className="space-y-1">
                <p className="font-semibold text-[var(--foreground)]">
                  How Competitor Displacement Intelligence is used
                </p>
                <p>
                  Track incumbent suppliers and aliases, separate verified contract end dates from clues, and surface
                  credible displacement openings. Filter upcoming contract windows, schedule verified renewal reminders,
                  use <strong>Add to Segment</strong> to move accounts into a <strong>Market Map</strong> for
                  research or monitoring, and run <strong>Detect</strong> on <strong>Opportunities</strong> to score
                  those displacement signals as deals.
                </p>
              </div>
            </div>
          </div>

          {wsLoading || loading || !data ? (
            <LoadingState label="Loading competitor displacement intelligence..." />
          ) : (
            <>
              {data.deliveredReminders && data.deliveredReminders.length > 0 && (
                <Card className="border-amber-300 bg-amber-50 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                    <Bell size={14} /> Upcoming Contract &amp; Renewal Reminders ({data.deliveredReminders.length})
                  </div>
                  <div className="mt-2 space-y-1.5 text-xs">
                    {data.deliveredReminders.map((rem) => (
                      <div
                        key={rem.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2"
                      >
                        <span>
                          <strong>{rem.accountName}</strong> ({rem.competitorName}) —{" "}
                          {rem.eventType.replace(/_/g, " ")} ({rem.leadDays}d lead reminder ·{" "}
                          {formatDate(rem.remindAt)})
                        </span>
                        <Button
                          variant="secondary"
                          className="h-7 px-2 text-[11px]"
                          disabled={busy}
                          onClick={async () => {
                            if (!workspaceId) return;
                            await acknowledgeSupplierReminder(workspaceId, rem.id);
                            await load();
                          }}
                        >
                          Acknowledge
                        </Button>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
              {/* 1. Competitor Watchlist */}
              <Card className="space-y-4 p-5">
                <div className="flex items-center gap-2">
                  <ShieldAlert size={16} className="text-[var(--brand-active)]" />
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">1. Competitor Watchlist & Aliases</h3>
                </div>

                <form onSubmit={handleCreateCompetitor} className="grid gap-2 md:grid-cols-5">
                  <input
                    type="text"
                    value={compName}
                    onChange={(e) => setCompName(e.target.value)}
                    placeholder="Competitor name (e.g. Cisco)"
                    className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs"
                    required
                  />
                  <input
                    type="text"
                    value={compAliases}
                    onChange={(e) => setCompAliases(e.target.value)}
                    placeholder="Aliases (comma-separated)"
                    className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs"
                  />
                  <input
                    type="text"
                    value={compProducts}
                    onChange={(e) => setCompProducts(e.target.value)}
                    placeholder="Products (e.g. Meraki, DNA)"
                    className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs"
                  />
                  <input
                    type="text"
                    value={compOffers}
                    onChange={(e) => setCompOffers(e.target.value)}
                    placeholder="Related offers"
                    className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs"
                  />
                  <Button type="submit" variant="primary" className="h-9 text-xs" disabled={busy}>
                    <Plus size={13} /> Add Competitor
                  </Button>
                </form>

                {data.competitors.length === 0 ? (
                  <p className="text-xs text-[var(--muted)]">No competitors tracked yet. Add one above.</p>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                    {data.competitors.map((c) => (
                      <div key={c.id} className="space-y-2 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[var(--foreground)]">{c.name}</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setFilterCompId(filterCompId === c.id ? "" : c.id)}
                              className="text-xs font-medium text-[var(--brand-active)] hover:underline"
                            >
                              {filterCompId === c.id ? "Show all" : "Filter"}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDeleteCompetitor(c.id, c.name)}
                              className="rounded p-1 text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                              aria-label={`Delete ${c.name}`}
                              title="Delete competitor"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {c.aliases.map((a) => (
                            <Badge key={a} tone="default">
                              {a}
                            </Badge>
                          ))}
                          {c.products.map((p) => (
                            <Badge key={p} tone="blue">
                              {p}
                            </Badge>
                          ))}
                        </div>
                        <div className="flex gap-1.5 pt-1">
                          <input
                            type="text"
                            value={aliasInput[c.id] ?? ""}
                            onChange={(e) => setAliasInput((prev) => ({ ...prev, [c.id]: e.target.value }))}
                            placeholder="Add alias..."
                            className="h-7 flex-1 rounded border border-[var(--line)] bg-white px-2 text-xs"
                          />
                          <Button
                            variant="secondary"
                            className="h-7 px-2 text-[11px]"
                            disabled={busy}
                            onClick={() => void handleAddAlias(c.id)}
                          >
                            Add
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* 2A. Discover Supplier Signals (Exa) */}
              {data.competitors.length > 0 && data.accounts.length > 0 && (
                <Card className="space-y-3 p-5">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">
                      2. Discover Supplier Signals (Exa)
                    </h3>
                    <p className="text-xs text-[var(--muted)]">
                      Select a competitor and target account to search the web for incumbent usage signals.
                    </p>
                  </div>
                  <div className="grid gap-2 md:grid-cols-3">
                    <select
                      value={evCompId}
                      onChange={(e) => setEvCompId(e.target.value)}
                      aria-label="Competitor"
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      {data.competitors.map((c) => (
                        <option key={c.id} value={c.id}>
                          Competitor: {c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={evAccId}
                      onChange={(e) => setEvAccId(e.target.value)}
                      aria-label="Target account"
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      {data.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          Target Account: {a.name} {a.country ? `(${a.country})` : ""}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="primary"
                      className="h-9 px-3 text-xs"
                      disabled={busy || !evCompId || !evAccId}
                      onClick={() => void handleDiscoverExa()}
                    >
                      <Sparkles size={13} /> Discover Signals (Exa)
                    </Button>
                  </div>
                </Card>
              )}

              {/* 2B. Record Manual Supplier Evidence */}
              {data.competitors.length > 0 && data.accounts.length > 0 && (
                <Card className="space-y-3 p-5">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">
                      Record Manual Supplier Evidence
                    </h3>
                    <p className="text-xs text-[var(--muted)]">
                      Optional: manually log a known contract, renewal date, or mention. Only Competitor and Target Account are required.
                    </p>
                  </div>

                  <form onSubmit={handleCreateEvidence} className="grid gap-2 md:grid-cols-4">
                    <select
                      value={evCompId}
                      onChange={(e) => setEvCompId(e.target.value)}
                      aria-label="Competitor"
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      {data.competitors.map((c) => (
                        <option key={c.id} value={c.id}>
                          Competitor: {c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={evAccId}
                      onChange={(e) => setEvAccId(e.target.value)}
                      aria-label="Target account"
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      {data.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          Target Account: {a.name} {a.country ? `(${a.country})` : ""}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={evProduct}
                      onChange={(e) => setEvProduct(e.target.value)}
                      placeholder="Product (optional)"
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs"
                    />
                    <select
                      value={evType}
                      onChange={(e) => {
                        const nextType = e.target.value as SupplierEvidenceType;
                        setEvType(nextType);
                        if ((nextType === "migration_vacancy" || nextType === "supplier_mention") && evStatus === "confirmed_use") {
                          setEvStatus("possible_use");
                        }
                      }}
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="contract_award">Contract / Award</option>
                      <option value="migration_vacancy">Migration Vacancy</option>
                      <option value="supplier_mention">Supplier Mention</option>
                      <option value="replacement_notice">Replacement Notice</option>
                    </select>

                    <select
                      value={evStatus}
                      onChange={(e) => setEvStatus(e.target.value as SupplierStatus)}
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="confirmed_use">Confirmed use</option>
                      <option value="possible_use">Possible use</option>
                      <option value="historical_use">Historical use</option>
                    </select>
                    <select
                      value={evDateType}
                      onChange={(e) => setEvDateType(e.target.value as SupplierDateType)}
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="end_date">Contract end date</option>
                      <option value="confirmed_renewal">Confirmed renewal</option>
                      <option value="unknown">Unknown date type</option>
                    </select>
                    <input
                      type="date"
                      value={evDate}
                      onChange={(e) => setEvDate(e.target.value)}
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    />
                    <select
                      value={evDateConf}
                      onChange={(e) => setEvDateConf(e.target.value as SupplierDateConfidence)}
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="verified">Verified date (triggers reminder)</option>
                      <option value="estimated">Estimated (no reminder)</option>
                      <option value="disputed">Disputed (no reminder)</option>
                      <option value="unknown">Unknown (no reminder)</option>
                    </select>

                    <input
                      type="text"
                      value={evExtensionClause}
                      onChange={(e) => setEvExtensionClause(e.target.value)}
                      placeholder="Extension clause (e.g. 12m auto-renew)"
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs"
                    />
                    <select
                      value={evMentionKind}
                      onChange={(e) => setEvMentionKind(e.target.value as SupplierMentionKind | "")}
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="">Mention kind (if mention)…</option>
                      <option value="customer_reference">Customer reference</option>
                      <option value="comparison">Comparison</option>
                      <option value="reseller">Reseller listing</option>
                      <option value="news">News mention</option>
                    </select>
                    <input
                      type="url"
                      value={evSourceUrl}
                      onChange={(e) => setEvSourceUrl(e.target.value)}
                      placeholder="Source URL"
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs md:col-span-2"
                    />
                    <input
                      type="text"
                      value={evExcerpt}
                      onChange={(e) => setEvExcerpt(e.target.value)}
                      placeholder="Permitted excerpt / note"
                      className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs md:col-span-3"
                    />
                    <Button type="submit" variant="primary" className="h-9 text-xs" disabled={busy}>
                      Save Evidence
                    </Button>
                  </form>
                </Card>
              )}

              {/* Ambiguous Competitor Matches Queue */}
              {(() => {
                const ambiguousItems = data.events.flatMap((ev) =>
                  ev.evidence
                    .filter((item) => item.mentionKind === "ambiguous_review" && item.status !== "rejected")
                    .map((item) => ({ ev, item })),
                );
                if (ambiguousItems.length === 0) return null;
                return (
                  <Card className="border-amber-300 bg-amber-50 p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                      <AlertCircle size={14} /> Ambiguous Competitor Matches — Needs Manual Review (
                      {ambiguousItems.length})
                    </div>
                    <div className="mt-2 space-y-2 text-xs">
                      {ambiguousItems.map(({ ev, item }) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div>
                              <strong>{ev.accountName}</strong> · Competitor: <strong>{ev.competitorName}</strong>
                              {item.sourceUrl ? (
                                <>
                                  {" "}
                                  ·{" "}
                                  <a
                                    href={item.sourceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[var(--brand-active)] underline"
                                  >
                                    {item.sourcePublisher || "Source"}
                                  </a>
                                </>
                              ) : null}
                            </div>
                            {item.sourceExcerpt ? (
                              <p className="line-clamp-2 text-[11px] text-[var(--muted)]">{item.sourceExcerpt}</p>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="secondary"
                              className="px-2.5 py-1 text-xs"
                              disabled={busy}
                              onClick={() =>
                                void handleUpdateRecord(
                                  item.id,
                                  item.version,
                                  { mentionKind: "news" },
                                  `Approved ${ev.competitorName} match for ${ev.accountName}.`,
                                )
                              }
                            >
                              <Check size={12} /> Approve Match
                            </Button>
                            <Button
                              variant="secondary"
                              className="px-2.5 py-1 text-xs"
                              disabled={busy}
                              onClick={() =>
                                void handleUpdateRecord(
                                  item.id,
                                  item.version,
                                  {
                                    status: "rejected",
                                    rejectionReason: "Ambiguous competitor name match",
                                  },
                                  `Rejected ambiguous match for ${ev.accountName}.`,
                                )
                              }
                            >
                              <X size={12} /> Reject
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </Card>
                );
              })()}

              {/* 3. Displacement & Renewal Radar */}
              <Card className="space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">
                      3. Incumbent Footprint & Renewal Radar ({data.events.length})
                    </h3>
                    <p className="text-xs text-[var(--muted)]">
                      Distinct accounts per competitor. Only verified dates schedule in-app reminders.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={filterCompId}
                      onChange={(e) => setFilterCompId(e.target.value)}
                      className="h-8 rounded-lg border border-[var(--line)] bg-white px-2"
                    >
                      <option value="">All competitors</option>
                      {data.competitors.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={filterProduct}
                      onChange={(e) => setFilterProduct(e.target.value)}
                      placeholder="Product"
                      className="h-8 w-28 rounded-lg border border-[var(--line)] bg-white px-2.5"
                    />
                    <input
                      type="text"
                      value={filterGeo}
                      onChange={(e) => setFilterGeo(e.target.value)}
                      placeholder="Country (e.g. GB, IN)"
                      className="h-8 w-36 rounded-lg border border-[var(--line)] bg-white px-2.5"
                    />
                    {members.length > 0 ? (
                      <select
                        value={filterOwnerId}
                        onChange={(e) => setFilterOwnerId(e.target.value)}
                        className="h-8 rounded-lg border border-[var(--line)] bg-white px-2"
                        aria-label="Filter by owner"
                      >
                        <option value="">All owners</option>
                        {members.map((m) => (
                          <option key={m.userId} value={m.userId}>
                            {m.name || m.email}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <div className="flex rounded-lg border border-[var(--line)] bg-white p-0.5">
                      {[undefined, 30, 90, 180, 365].map((days) => (
                        <button
                          key={days ?? "all"}
                          type="button"
                          onClick={() => setFilterWindow(days)}
                          className={`rounded-md px-2.5 py-1 font-medium transition ${
                            filterWindow === days
                              ? "bg-[var(--navy)] text-white"
                              : "text-[var(--muted)] hover:text-[var(--foreground)]"
                          }`}
                        >
                          {days ? `${days}d` : "All"}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {data.events.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[var(--muted)]">
                    <Search size={20} className="mx-auto mb-2 opacity-40" />
                    No matching incumbent supplier records found.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {data.events.map((ev) => {
                      const sb = STATUS_BADGE[ev.status] ?? STATUS_BADGE.possible_use;
                      const cb = CONFIDENCE_BADGE[ev.dateConfidence] ?? CONFIDENCE_BADGE.unknown;
                      return (
                        <div key={ev.id} className="space-y-2.5 rounded-xl border border-[var(--line)] p-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-[var(--foreground)]">{ev.accountName}</span>
                                <Badge tone="default">{ev.competitorName}</Badge>
                                <Badge tone={sb.tone}>{sb.label}</Badge>
                                <Badge tone={cb.tone}>{cb.label}</Badge>
                                {ev.geography && <Badge tone="default">{ev.geography}</Badge>}
                                {ev.product && <Badge tone="blue">{ev.product}</Badge>}
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
                                <span>
                                  {ev.dateType === "end_date"
                                    ? "Contract end date:"
                                    : ev.dateType === "confirmed_renewal"
                                      ? "Confirmed renewal:"
                                      : "Date:"}{" "}
                                  <strong>{ev.effectiveDate ? formatDate(ev.effectiveDate) : "Not set"}</strong>
                                </span>
                                {ev.extensionClause && (
                                  <span>
                                    Extension: <strong>{ev.extensionClause}</strong>
                                  </span>
                                )}
                                {ev.scheduledReminders.length > 0 && (
                                  <span className="inline-flex items-center gap-1 text-emerald-700">
                                    <Bell size={12} /> {ev.scheduledReminders.length} reminder(s) scheduled
                                  </span>
                                )}
                                {ev.linkedOpportunities.length > 0 && (
                                  <Link
                                    href="/accounts/opportunities"
                                    className="font-medium text-[var(--brand-active)] hover:underline"
                                  >
                                    {ev.linkedOpportunities.length} linked project(s)
                                  </Link>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {ev.status !== "confirmed_use" &&
                                ev.status !== "historical_use" &&
                                ((ev.evidenceType !== "migration_vacancy" && ev.evidenceType !== "supplier_mention") ||
                                  ev.evidence.some((item) => item.evidenceType === "contract_award")) && (
                                <Button
                                  variant="primary"
                                  className="px-2.5 py-1 text-xs"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleUpdateRecord(
                                      ev.id,
                                      ev.version,
                                      { status: "confirmed_use" },
                                      `Confirmed ${ev.competitorName} at ${ev.accountName}.`,
                                    )
                                  }
                                >
                                  <Check size={12} /> Confirm Use
                                </Button>
                              )}
                              {ev.status !== "historical_use" && (
                                <Button
                                  variant="secondary"
                                  className="px-2.5 py-1 text-xs"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleUpdateRecord(
                                      ev.id,
                                      ev.version,
                                      { replacementNotice: true },
                                      `Marked ${ev.competitorName} as historical (replacement notice) and cancelled reminders.`,
                                    )
                                  }
                                >
                                  <History size={12} /> Replacement Notice
                                </Button>
                              )}
                              {ev.status !== "rejected" && (
                                <Button
                                  variant="secondary"
                                  className="px-2.5 py-1 text-xs"
                                  disabled={busy}
                                  onClick={() => {
                                    const reason = window.prompt(
                                      `Reason for dismissing ${ev.accountName} match:`,
                                      "Not current incumbent use",
                                    );
                                    if (!reason || !reason.trim()) return;
                                    void handleUpdateRecord(
                                      ev.id,
                                      ev.version,
                                      { status: "rejected", rejectionReason: reason.trim() },
                                      `Rejected match for ${ev.accountName}.`,
                                    );
                                  }}
                                >
                                  <X size={12} /> Reject
                                </Button>
                              )}
                              {data.markets.length > 0 && (
                                <div className="inline-flex items-center gap-1">
                                  <select
                                    value={segmentChoice[ev.id] ?? data.markets[0].id}
                                    onChange={(e) =>
                                      setSegmentChoice((prev) => ({ ...prev, [ev.id]: e.target.value }))
                                    }
                                    className="h-7 rounded border border-[var(--line)] bg-white px-1.5 text-[11px]"
                                  >
                                    {data.markets.map((m) => (
                                      <option key={m.id} value={m.id}>
                                        {m.name}
                                      </option>
                                    ))}
                                  </select>
                                  <Button
                                    variant="secondary"
                                    className="h-7 px-2 text-[11px]"
                                    disabled={busy}
                                    onClick={() => void handleAddToSegment(ev.id)}
                                  >
                                    <BookmarkPlus size={12} /> Add to Segment
                                  </Button>
                                </div>
                              )}
                              <Button
                                variant="secondary"
                                className="px-2.5 py-1 text-xs text-red-600 hover:bg-red-50"
                                disabled={busy}
                                onClick={() =>
                                  void handleDeleteAccountGroup(ev.competitorId, ev.accountId, ev.accountName)
                                }
                              >
                                <Trash2 size={12} /> Delete
                              </Button>
                            </div>
                          </div>

                          {/* Evidence Sources Drill-down */}
                          <div className="space-y-1.5 rounded-lg bg-[#fafaf8] p-2.5 text-xs">
                            <div className="font-medium text-[var(--foreground)]">
                              Evidence ({ev.evidence.length})
                            </div>
                            {ev.evidence.map((item) => (
                              <div key={item.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-[var(--line)] pt-1.5 first:border-t-0 first:pt-0">
                                <div className="space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge tone="default">{item.evidenceType.replace(/_/g, " ")}</Badge>
                                    {item.mentionKind && (
                                      <Badge tone="blue">{item.mentionKind.replace(/_/g, " ")}</Badge>
                                    )}
                                    {item.extensionClause && (
                                      <Badge tone="default">Ext: {item.extensionClause}</Badge>
                                    )}
                                    {item.sourceUrl ? (
                                      <a
                                        href={item.sourceUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 font-medium text-[var(--brand-active)] hover:underline"
                                      >
                                        {item.sourcePublisher || item.sourceUrl} <ExternalLink size={11} />
                                      </a>
                                    ) : (
                                      <span className="text-[var(--muted)]">{item.sourcePublisher || "Manual entry"}</span>
                                    )}
                                  </div>
                                  {item.sourceExcerpt && <p className="text-[var(--muted)]">{item.sourceExcerpt}</p>}
                                  {item.rejectionReason && (
                                    <p className="inline-flex items-center gap-1 text-amber-700">
                                      <AlertCircle size={11} /> Rejection reason: {item.rejectionReason}
                                    </p>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="text-[11px] text-[var(--muted)]">{formatDate(item.updatedAt)}</span>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleDeleteEvidence(item.id)}
                                    className="rounded p-1 text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                                    aria-label="Delete evidence item"
                                    title="Delete evidence"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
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
