"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bookmark,
  Check,
  Compass,
  Globe2,
  Info,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Table2,
  Trash2,
  Upload,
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
import { RegionalMap } from "@/components/discover/RegionalMap";
import { useWorkspace } from "@/hooks/useWorkspace";
import { formatDate } from "@/lib/utils/dates";
import {
  createMarket,
  deleteMarket,
  getJobStatus,
  getMarketAccounts,
  listMarkets,
  previewCsvImport,
  previewMarket,
  resolveMarketSubsidiary,
  retryJob,
  sendMarketAccountsToMonitor,
  updateMarket,
  type CsvImportRowInput,
  type CsvPreviewResult,
  type MarketAccountsResponse,
  type MarketCriteria,
  type MarketFilterState,
  type MarketSummary,
} from "@/lib/api/markets";
import { listPlaybooks, type PlaybookView } from "@/lib/api/playbooks";
import { startBatchResearchRun } from "@/lib/api/research";

function parseCsvText(raw: string): CsvImportRowInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const headerParts = lines[0]!.split(",").map((p) => p.trim().replace(/^"|"$/g, "").toLowerCase());
  const hasHeader = headerParts.some((h) => /company|name|account_?id|domain/.test(h));
  const startIdx = hasHeader ? 1 : 0;

  const findCol = (patterns: RegExp[], fallback: number) => {
    if (!hasHeader) return fallback;
    const idx = headerParts.findIndex((h) => patterns.some((p) => p.test(h)));
    return idx >= 0 ? idx : -1;
  };

  const accountIdIdx = hasHeader ? findCol([/^account_?id$/], -1) : -1;
  const companyIdx = findCol([/^company/, /^name$/], 0);
  const domainIdx = findCol([/^domain/, /^website/], 1);
  const countryIdx = findCol([/^country/, /^region/], 2);
  const industryIdx = findCol([/^industry/], 3);
  const sizeIdx = findCol([/^size/], 4);

  const rows: CsvImportRowInput[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const parts = lines[i]!.split(",").map((p) => p.trim().replace(/^"|"$/g, ""));
    rows.push({
      accountId: accountIdIdx >= 0 ? parts[accountIdIdx] || null : null,
      company: companyIdx >= 0 ? parts[companyIdx] ?? "" : "",
      domain: domainIdx >= 0 ? parts[domainIdx] || null : null,
      country: countryIdx >= 0 ? parts[countryIdx] || null : null,
      industry: industryIdx >= 0 ? parts[industryIdx] || null : null,
      sizeBand: sizeIdx >= 0 ? parts[sizeIdx] || null : null,
    });
  }
  return rows;
}

export default function MarketIntelligenceMapPage() {
  const { workspaceId, loading: wsLoading } = useWorkspace();

  const [marketsList, setMarketsList] = useState<MarketSummary[]>([]);
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(null);
  const [marketView, setMarketView] = useState<MarketAccountsResponse | null>(null);
  const [filters, setFilters] = useState<MarketFilterState>({});
  const [mapMode, setMapMode] = useState<"map" | "table">("map");
  const [selectedAccounts, setSelectedAccounts] = useState<Set<string>>(new Set());

  const [contractMin, setContractMin] = useState<string>("");
  const [contractMax, setContractMax] = useState<string>("");
  const [currency, setCurrency] = useState<string>("GBP");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Builder Modal
  const [builderOpen, setBuilderOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [offerInput, setOfferInput] = useState("");
  const [websiteInput, setWebsiteInput] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [previewToken, setPreviewToken] = useState<string | null>(null);
  const [estimatedUnits, setEstimatedUnits] = useState<number>(1);
  const [costCeiling, setCostCeiling] = useState<number>(5);
  const [marketName, setMarketName] = useState("");
  const [criteria, setCriteria] = useState<MarketCriteria | null>(null);
  const [criteriaText, setCriteriaText] = useState({
    industries: "",
    countries: "",
    sizeBands: "",
    products: "",
    technologies: "",
  });
  const [csvRows, setCsvRows] = useState<CsvImportRowInput[]>([]);
  const [csvPreview, setCsvPreview] = useState<CsvPreviewResult | null>(null);
  const [approvedSubsidiaries, setApprovedSubsidiaries] = useState<Record<string, boolean>>({});
  const [creatingMarket, setCreatingMarket] = useState(false);
  const [sendingMonitor, setSendingMonitor] = useState(false);
  const [researchingSelected, setResearchingSelected] = useState(false);
  const [playbooks, setPlaybooks] = useState<PlaybookView[]>([]);
  const [activePlaybookKey, setActivePlaybookKey] = useState<string>("infrastructure");
  const [selectedPlaybookKey, setSelectedPlaybookKey] = useState<string>("");
  const [failedJob, setFailedJob] = useState<{ id: string; message: string } | null>(null);
  const [modalFailedJobId, setModalFailedJobId] = useState<string | null>(null);
  const [retryingJob, setRetryingJob] = useState(false);

  const loadMarkets = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const [res, pbRes] = await Promise.all([
        listMarkets(workspaceId),
        listPlaybooks(workspaceId).catch(() => ({ playbooks: [] as PlaybookView[], activeTemplateKey: "infrastructure" })),
      ]);
      setMarketsList(res.markets);
      setSelectedMarketId((cur) => cur ?? res.markets[0]?.id ?? null);
      const activePbs = pbRes.playbooks.filter((p) => !p.archived);
      setPlaybooks(activePbs);
      setActivePlaybookKey(pbRes.activeTemplateKey || "infrastructure");
      setSelectedPlaybookKey((cur) => cur || pbRes.activeTemplateKey || activePbs[0]?.templateKey || "");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load market maps");
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  const loadMarketDetail = useCallback(
    async (marketId: string, activeFilters?: MarketFilterState, page = 1) => {
      if (!workspaceId) return;
      try {
        let resolvedFilters = activeFilters;
        if (!resolvedFilters && typeof window !== "undefined") {
          const savedLocal = window.localStorage.getItem(`market_filters_${marketId}`);
          if (savedLocal) {
            try {
              resolvedFilters = JSON.parse(savedLocal) as MarketFilterState;
            } catch {
              // ignore invalid localStorage
            }
          }
        }
        const res = await getMarketAccounts(workspaceId, marketId, {
          filters: resolvedFilters,
          page,
          pageSize: 10,
        });
        setMarketView(res);
        const initialFilters = resolvedFilters ?? res.market.filters ?? {};
        setFilters(initialFilters);
        setContractMin(res.market.annualContractMin !== null ? String(res.market.annualContractMin) : "");
        setContractMax(res.market.annualContractMax !== null ? String(res.market.annualContractMax) : "");
        setCurrency(res.market.currency || "GBP");
        setSelectedAccounts(new Set());
        setFailedJob(null);
        setError(null);
        if (res.market.lastJobId) {
          void getJobStatus(res.market.lastJobId)
            .then((job) => {
              if (job.status === "failed") {
                setFailedJob({
                  id: job.id,
                  message: job.error?.message || "The last market discovery job failed.",
                });
              }
            })
            .catch(() => {
              // ignore transient job status check failure
            });
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load market accounts");
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    void loadMarkets();
  }, [loadMarkets]);

  useEffect(() => {
    if (selectedMarketId) {
      void loadMarketDetail(selectedMarketId);
    }
  }, [selectedMarketId, loadMarketDetail]);

  async function handlePreviewMarket(e: React.FormEvent) {
    e.preventDefault();
    if (!workspaceId) return;
    setPreviewing(true);
    setModalError(null);
    setError(null);
    try {
      const res = await previewMarket({
        workspaceId,
        website: websiteInput.trim() || null,
        offerText: offerInput.trim() || null,
      });
      setPreviewToken(res.previewToken);
      setCriteria(res.criteria);
      setCriteriaText({
        industries: res.criteria.industries.join(", "),
        countries: res.criteria.countries.join(", "),
        sizeBands: res.criteria.sizeBands.join(", "),
        products: res.criteria.products.join(", "),
        technologies: res.criteria.technologies.join(", "),
      });
      setEstimatedUnits(res.estimatedUnits);
      setCostCeiling(Math.max(res.estimatedUnits, 5));
      if (!marketName.trim()) {
        setMarketName(res.criteria.offer.slice(0, 60));
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Could not preview market");
    } finally {
      setPreviewing(false);
    }
  }

  async function handleCsvFile(file: File | null) {
    if (!file || !workspaceId) return;
    const text = await file.text();
    const parsed = parseCsvText(text);
    setCsvRows(parsed);
    setApprovedSubsidiaries({});
    if (parsed.length > 0) {
      try {
        const res = await previewCsvImport({ workspaceId, rows: parsed });
        setCsvPreview(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not preview CSV");
      }
    }
  }

  async function pollJobUntilDone(jobId: string) {
    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise((r) => setTimeout(r, 1000));
      const job = await getJobStatus(jobId);
      if (job.status === "complete" || job.status === "partial") return;
      if (job.status === "failed") {
        throw new Error(job.error?.message || "Market creation job failed");
      }
    }
  }

  async function handleCreateMarket(e: React.FormEvent) {
    e.preventDefault();
    if (!workspaceId || !previewToken || !criteria) return;
    setCreatingMarket(true);
    setModalError(null);
    setModalFailedJobId(null);
    setError(null);
    let activeJobId: string | null = null;
    try {
      const key = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
      const approvedSubs =
        csvPreview?.ambiguousSubsidiaries
          .filter((s, idx) => approvedSubsidiaries[`${s.company}-${idx}`])
          .map((s) => ({ company: s.company, domain: s.domain, country: s.country })) ?? [];
      const splitList = (s: string) =>
        s
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
      const reviewedCriteria: MarketCriteria = {
        ...criteria,
        industries: splitList(criteriaText.industries),
        countries: splitList(criteriaText.countries).map((c) => c.toUpperCase()),
        sizeBands: splitList(criteriaText.sizeBands),
        products: splitList(criteriaText.products),
        technologies: splitList(criteriaText.technologies),
      };
      const res = await createMarket(
        {
          workspaceId,
          previewToken,
          name: marketName.trim() || criteria.offer.slice(0, 60),
          reviewedCriteria,
          costCeiling,
          csvRows: csvRows.length > 0 ? csvRows : undefined,
          approvedSubsidiaries: approvedSubs.length > 0 ? approvedSubs : undefined,
        },
        key,
      );
      if (res.jobId && res.status !== "complete") {
        activeJobId = res.jobId;
        setNotice("Building Market Intelligence Map…");
        await pollJobUntilDone(res.jobId);
      }
      setBuilderOpen(false);
      setModalError(null);
      setModalFailedJobId(null);
      setPreviewToken(null);
      setCriteria(null);
      setCsvRows([]);
      setCsvPreview(null);
      setApprovedSubsidiaries({});
      setNotice("Market Intelligence Map created.");
      await loadMarkets();
      setSelectedMarketId(res.marketId);
    } catch (err) {
      if (activeJobId) setModalFailedJobId(activeJobId);
      setModalError(err instanceof Error ? err.message : "Could not create market");
    } finally {
      setCreatingMarket(false);
    }
  }

  async function handleRetryJob(jobId: string, inModal: boolean) {
    setRetryingJob(true);
    if (inModal) setModalError(null);
    else setError(null);
    try {
      await retryJob(jobId);
      setNotice("Retrying Market Intelligence Map job…");
      await pollJobUntilDone(jobId);
      setFailedJob(null);
      if (inModal) {
        setModalFailedJobId(null);
        setBuilderOpen(false);
        setPreviewToken(null);
        setCriteria(null);
        setCsvRows([]);
        setCsvPreview(null);
        setApprovedSubsidiaries({});
      }
      setNotice("Market Intelligence Map job completed.");
      await loadMarkets();
      if (selectedMarketId) {
        await loadMarketDetail(selectedMarketId, filters);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not retry job";
      if (inModal) setModalError(msg);
      else setError(msg);
    } finally {
      setRetryingJob(false);
    }
  }

  function toggleFilter<K extends keyof MarketFilterState>(key: K, value: NonNullable<MarketFilterState[K]>[number]) {
    if (!selectedMarketId) return;
    const current = (filters[key] ?? []) as string[];
    const nextArr = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    const nextFilters: MarketFilterState = {
      ...filters,
      [key]: nextArr.length > 0 ? nextArr : undefined,
    };
    setFilters(nextFilters);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(`market_filters_${selectedMarketId}`, JSON.stringify(nextFilters));
    }
    void loadMarketDetail(selectedMarketId, nextFilters);
  }

  async function handleSaveSegmentAndRange() {
    if (!workspaceId || !marketView) return;
    setError(null);
    try {
      const minVal = contractMin.trim() ? Number(contractMin) : null;
      const maxVal = contractMax.trim() ? Number(contractMax) : null;
      await updateMarket(workspaceId, marketView.market.id, {
        version: marketView.market.version,
        filters,
        annualContractMin: minVal,
        annualContractMax: maxVal,
        currency,
      });
      setNotice("Saved dynamic segment filters and contract assumptions.");
      await loadMarketDetail(marketView.market.id, filters);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save segment");
    }
  }

  async function handleDeleteMarket() {
    if (!workspaceId || !selectedMarketId) return;
    if (typeof window !== "undefined" && !window.confirm("Delete this Market Map?")) {
      return;
    }
    setError(null);
    try {
      await deleteMarket(workspaceId, selectedMarketId);
      setMarketView(null);
      setSelectedMarketId(null);
      setNotice("Market Map deleted.");
      await loadMarkets();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete market");
    }
  }

  const selectedPlaybook = useMemo(
    () => playbooks.find((p) => p.templateKey === selectedPlaybookKey),
    [playbooks, selectedPlaybookKey],
  );

  async function handleSendToMonitor() {
    if (!workspaceId || !marketView || selectedAccounts.size === 0) return;
    const pbLabel = selectedPlaybook ? ` using playbook "${selectedPlaybook.name}"` : "";
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Send ${selectedAccounts.size} selected eligible account(s) to Monitor${pbLabel}? Scheduled monitor checks use workspace research units.`,
      )
    ) {
      return;
    }
    setSendingMonitor(true);
    setError(null);
    try {
      const res = await sendMarketAccountsToMonitor(
        workspaceId,
        marketView.market.id,
        [...selectedAccounts],
        undefined,
        selectedPlaybook?.templateKey,
      );
      setNotice(
        `Added ${res.monitoredCount} eligible account(s) to Monitor${pbLabel}${
          res.excludedCount > 0 ? ` (${res.excludedCount} customer/blocked excluded)` : ""
        }.`,
      );
      await loadMarketDetail(marketView.market.id, filters);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send accounts to Monitor");
    } finally {
      setSendingMonitor(false);
    }
  }

  async function handleResearchSelected() {
    if (!workspaceId || !marketView || selectedAccounts.size === 0) return;
    const ids = [...selectedAccounts].slice(0, 50);
    const pbLabel = selectedPlaybook ? ` using playbook "${selectedPlaybook.name}"` : "";
    const truncatedNote = selectedAccounts.size > 50 ? " (first 50 selected; batch limit is 50)" : "";
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Run research on ${ids.length} selected account(s)${pbLabel}${truncatedNote}? This uses workspace research units.`,
      )
    ) {
      return;
    }
    setResearchingSelected(true);
    setError(null);
    try {
      const res = await startBatchResearchRun(workspaceId, {
        accountIds: ids,
        playbookVersionId: selectedPlaybook?.id,
      });
      setNotice(
        `Queued research for ${res.queued.length} account(s)${pbLabel}${
          res.skipped.length > 0 ? ` (${res.skipped.length} skipped)` : ""
        }. Researched accounts are promoted to Accounts.`,
      );
      await loadMarketDetail(marketView.market.id, filters);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start research for selected accounts");
    } finally {
      setResearchingSelected(false);
    }
  }

  const maxRegionCount = useMemo(() => {
    if (!marketView?.regionalTotals.length) return 1;
    return Math.max(1, ...marketView.regionalTotals.map((r) => r.count));
  }, [marketView]);

  if (wsLoading || loading) return <LoadingState />;

  return (
    <RequireCap cap="view_accounts">
      {() => (
      <div className="space-y-6">
        <PageHeader
          title="AI Market Intelligence Map"
          description="Turn an offer into a searchable set of accounts, inspect regional coverage, and monitor high-fit prospects."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {marketsList.length > 0 ? (
                <div className="flex items-center gap-1.5">
                  <select
                    value={selectedMarketId ?? ""}
                    onChange={(e) => setSelectedMarketId(e.target.value)}
                    className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-sm text-[var(--foreground)]"
                  >
                    {marketsList.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    className="px-2.5 py-2 text-xs"
                    onClick={() => void handleDeleteMarket()}
                    aria-label="Delete Market Map"
                    title="Delete selected Market Map"
                  >
                    <Trash2 size={14} />
                  </Button>
                  {marketView ? (
                    <select
                      aria-label="Refresh schedule"
                      title="Automatic market refresh schedule"
                      value={marketView.market.refreshSchedule ?? "manual"}
                      onChange={async (e) => {
                        if (!workspaceId || !selectedMarketId) return;
                        const nextSchedule = e.target.value as "manual" | "daily" | "weekly";
                        setError(null);
                        try {
                          await updateMarket(workspaceId, selectedMarketId, {
                            version: marketView.market.version,
                            refreshSchedule: nextSchedule,
                          });
                          setNotice(`Refresh schedule set to ${nextSchedule}.`);
                          await loadMarketDetail(selectedMarketId, filters, marketView.page);
                        } catch (err) {
                          setError(err instanceof Error ? err.message : "Could not update refresh schedule");
                        }
                      }}
                      className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-2.5 py-2 text-xs text-[var(--foreground)]"
                    >
                      <option value="manual">Refresh: Manual</option>
                      <option value="daily">Refresh: Daily</option>
                      <option value="weekly">Refresh: Weekly</option>
                    </select>
                  ) : null}
                </div>
              ) : null}
              <Button variant="primary" onClick={() => setBuilderOpen(true)}>
                <Plus size={15} /> New Market Map
              </Button>
            </div>
          }
        />

        {error ? <ErrorState message={error} /> : null}
        {failedJob ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900">
            <span>Last market job failed: {failedJob.message}</span>
            <Button
              type="button"
              variant="secondary"
              className="px-3 py-1 text-xs"
              disabled={retryingJob}
              onClick={() => void handleRetryJob(failedJob.id, false)}
            >
              <RotateCcw size={13} />
              {retryingJob ? "Retrying…" : "Retry failed job"}
            </Button>
          </div>
        ) : null}
        {notice ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
            {notice}
          </div>
        ) : null}

        <div className="rounded-[12px] border border-[var(--line)] bg-[var(--soft)] px-4 py-3 text-xs text-[var(--muted)]">
          <div className="flex items-start gap-2.5">
            <Info size={16} className="mt-0.5 shrink-0 text-[var(--brand-active)]" aria-hidden />
            <div className="space-y-1">
              <p className="font-semibold text-[var(--foreground)]">How AI Market Intelligence Map is used</p>
              <p>
                Map any specific product, service, or campaign independently of your main onboarding setup. Filter
                regional coverage by country, industry, or company size, then choose a <strong>Playbook</strong> to{" "}
                <strong>Research</strong> selected accounts or send them to <strong>Monitors</strong>—both promote
                accounts into your <strong>Watchlist</strong>. To turn researched signals into ranked deals, run{" "}
                <strong>Detect</strong> on the <strong>Opportunities</strong> page.
              </p>
            </div>
          </div>
        </div>

        {!marketView ? (
          <Card>
            <div className="py-10 text-center">
              <Compass size={28} className="mx-auto text-[var(--muted)]" />
              <p className="mt-2 text-sm font-semibold text-[var(--foreground)]">No Market Map yet</p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Enter your website or offer description to preview target industries, geographies, and eligible accounts.
              </p>
              <Button variant="primary" className="mt-4" onClick={() => setBuilderOpen(true)}>
                <Plus size={14} /> Create Market Map
              </Button>
            </div>
          </Card>
        ) : (
          <>
            {/* Observed Coverage + Optional Annual Potential */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <Card>
                <p className="text-[11px] font-medium text-[var(--muted)]">
                  {marketView.coverage.observedCoverageLabel} · Known
                </p>
                <p className="mt-1 text-2xl font-bold text-[var(--foreground)]">
                  {marketView.coverage.knownAccounts}
                </p>
              </Card>
              <Card>
                <p className="text-[11px] font-medium text-[var(--muted)]">High Fit (Industry + Size)</p>
                <p className="mt-1 text-2xl font-bold text-emerald-700">{marketView.coverage.highFit}</p>
              </Card>
              <Card>
                <p className="text-[11px] font-medium text-[var(--muted)]">Monitored</p>
                <p className="mt-1 text-2xl font-bold text-[var(--foreground)]">{marketView.coverage.monitored}</p>
              </Card>
              <Card>
                <p className="text-[11px] font-medium text-[var(--muted)]">Active Hypotheses</p>
                <p className="mt-1 text-2xl font-bold text-[var(--foreground)]">
                  {marketView.coverage.activeHypotheses}
                </p>
              </Card>
              <Card>
                <p className="text-[11px] font-medium text-[var(--muted)]">Untouched High-Fit</p>
                <p className="mt-1 text-2xl font-bold text-amber-700">
                  {marketView.coverage.untouchedHighFit}
                </p>
              </Card>
              <Card>
                <p className="text-[11px] font-medium text-[var(--muted)]">Annual Potential</p>
                {marketView.annualPotential ? (
                  <>
                    <p className="mt-1 text-lg font-bold text-[var(--foreground)]">
                      {marketView.annualPotential.currency}{" "}
                      {marketView.annualPotential.minTotal.toLocaleString()}–
                      {marketView.annualPotential.maxTotal.toLocaleString()}
                    </p>
                    <p className="text-[10px] text-[var(--muted)]" title={marketView.annualPotential.assumptions}>
                      {marketView.annualPotential.assumptions} · As of {formatDate(marketView.annualPotential.asOfDate)}
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-[var(--muted)]">Enter contract range below</p>
                )}
              </Card>
            </div>

            {/* Regional Map / Table + Filter Bar */}
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">Regional Coverage</h3>
                  <p className="text-xs text-[var(--muted)]">
                    Click a region to filter accounts. Snapshot: {formatDate(marketView.snapshotTime)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant={mapMode === "map" ? "primary" : "secondary"}
                    className="px-2.5 py-1.5 text-xs"
                    onClick={() => setMapMode("map")}
                  >
                    <Globe2 size={13} /> Regional Map
                  </Button>
                  <Button
                    variant={mapMode === "table" ? "primary" : "secondary"}
                    className="px-2.5 py-1.5 text-xs"
                    onClick={() => setMapMode("table")}
                  >
                    <Table2 size={13} /> Accessible Table
                  </Button>
                </div>
              </div>

              {mapMode === "map" ? (
                <RegionalMap
                  regionalTotals={marketView.regionalTotals}
                  rows={marketView.mapRows ?? marketView.rows}
                  unknownCount={marketView.unknownCount}
                  selectedTerritories={filters.territories ?? []}
                  maxRegionCount={maxRegionCount}
                  onToggleTerritory={(region) => toggleFilter("territories", region)}
                  onClearTerritories={() => {
                    if (!selectedMarketId) return;
                    const nextFilters: MarketFilterState = { ...filters };
                    delete nextFilters.territories;
                    setFilters(nextFilters);
                    if (typeof window !== "undefined") {
                      window.localStorage.setItem(`market_filters_${selectedMarketId}`, JSON.stringify(nextFilters));
                    }
                    void loadMarketDetail(selectedMarketId, nextFilters);
                  }}
                  onSelectAccount={(accountId) =>
                    setSelectedAccounts((prev) => {
                      const next = new Set(prev);
                      if (next.has(accountId)) next.delete(accountId);
                      else next.add(accountId);
                      return next;
                    })
                  }
                />
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--line)] text-[var(--muted)]">
                      <th className="py-2">Region</th>
                      <th className="py-2">Distinct Accounts</th>
                      <th className="py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {marketView.regionalTotals.map((r) => (
                      <tr key={r.region}>
                        <td className="py-2 font-medium">{r.region}</td>
                        <td className="py-2">{r.count}</td>
                        <td className="py-2">
                          <button
                            type="button"
                            onClick={() => toggleFilter("territories", r.region)}
                            className="text-[var(--brand-active)] hover:underline"
                          >
                            {filters.territories?.includes(r.region) ? "Clear filter" : "Filter"}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {marketView.unknownCount > 0 ? (
                      <tr>
                        <td className="py-2 font-medium">Unknown location</td>
                        <td className="py-2">{marketView.unknownCount}</td>
                        <td className="py-2">
                          <button
                            type="button"
                            onClick={() => toggleFilter("territories", "UNKNOWN")}
                            className="text-[var(--brand-active)] hover:underline"
                          >
                            {filters.territories?.includes("UNKNOWN") ? "Clear filter" : "Filter"}
                          </button>
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              )}

              {/* Filter Bar + Dynamic Segment & Contract Range Save */}
              <div className="mt-4 space-y-3 border-t border-[var(--line)] pt-3">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(["high", "partial", "low"] as const).map((level) => (
                    <button
                      key={level}
                      type="button"
                      onClick={() => toggleFilter("fit", level)}
                      className={`rounded-full px-2.5 py-1 font-medium capitalize ${
                        filters.fit?.includes(level)
                          ? "bg-[var(--brand)] text-white"
                          : "bg-[var(--chip-bg)] text-[var(--foreground)]"
                      }`}
                    >
                      {level} fit
                    </button>
                  ))}
                  {(["monitored", "untouched", "active_hypothesis"] as const).map((act) => (
                    <button
                      key={act}
                      type="button"
                      onClick={() => toggleFilter("activity", act)}
                      className={`rounded-full px-2.5 py-1 font-medium ${
                        filters.activity?.includes(act)
                          ? "bg-[var(--brand)] text-white"
                          : "bg-[var(--chip-bg)] text-[var(--foreground)]"
                      }`}
                    >
                      {act === "active_hypothesis" ? "Active hypothesis" : act === "monitored" ? "Monitored" : "Untouched"}
                    </button>
                  ))}
                  {(["prospect", "customer", "blocked"] as const).map((cs) => (
                    <button
                      key={`cs-${cs}`}
                      type="button"
                      onClick={() => toggleFilter("customerStatuses", cs)}
                      className={`rounded-full px-2.5 py-1 font-medium capitalize ${
                        filters.customerStatuses?.includes(cs)
                          ? "bg-[var(--brand)] text-white"
                          : "bg-[var(--chip-bg)] text-[var(--foreground)]"
                      }`}
                    >
                      {cs}
                    </button>
                  ))}
                  {Array.from(
                    new Set([...(marketView.filterOptions?.industries ?? []), ...(filters.industries ?? [])]),
                  ).map((ind) => (
                    <button
                      key={`ind-${ind}`}
                      type="button"
                      onClick={() => toggleFilter("industries", ind)}
                      className={`rounded-full px-2.5 py-1 font-medium ${
                        filters.industries?.includes(ind)
                          ? "bg-[var(--brand)] text-white"
                          : "bg-[var(--chip-bg)] text-[var(--foreground)]"
                      }`}
                    >
                      {ind}
                    </button>
                  ))}
                  {Array.from(
                    new Set([...(marketView.filterOptions?.sizeBands ?? []), ...(filters.sizeBands ?? [])]),
                  ).map((sz) => (
                    <button
                      key={`sz-${sz}`}
                      type="button"
                      onClick={() => toggleFilter("sizeBands", sz)}
                      className={`rounded-full px-2.5 py-1 font-medium ${
                        filters.sizeBands?.includes(sz)
                          ? "bg-[var(--brand)] text-white"
                          : "bg-[var(--chip-bg)] text-[var(--foreground)]"
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                  {Array.from(
                    new Set([...(marketView.filterOptions?.growthSignals ?? []), ...(filters.growthSignals ?? [])]),
                  ).map((g) => (
                    <button
                      key={`gr-${g}`}
                      type="button"
                      onClick={() => toggleFilter("growthSignals", g)}
                      className={`rounded-full px-2.5 py-1 font-medium ${
                        filters.growthSignals?.includes(g)
                          ? "bg-[var(--brand)] text-white"
                          : "bg-[var(--chip-bg)] text-[var(--foreground)]"
                      }`}
                    >
                      Growth: {g}
                    </button>
                  ))}
                  {Array.from(
                    new Set([...(marketView.filterOptions?.technologies ?? []), ...(filters.technologies ?? [])]),
                  ).map((tech) => (
                    <button
                      key={`tech-${tech}`}
                      type="button"
                      onClick={() => toggleFilter("technologies", tech)}
                      className={`rounded-full px-2.5 py-1 font-medium ${
                        filters.technologies?.includes(tech)
                          ? "bg-[var(--brand)] text-white"
                          : "bg-[var(--chip-bg)] text-[var(--foreground)]"
                      }`}
                    >
                      Tech: {tech}
                    </button>
                  ))}
                  {Array.from(
                    new Set([...(marketView.filterOptions?.incumbents ?? []), ...(filters.incumbents ?? [])]),
                  ).map((inc) => (
                    <button
                      key={`inc-${inc}`}
                      type="button"
                      onClick={() => toggleFilter("incumbents", inc)}
                      className={`rounded-full px-2.5 py-1 font-medium ${
                        filters.incumbents?.includes(inc)
                          ? "bg-[var(--brand)] text-white"
                          : "bg-[var(--chip-bg)] text-[var(--foreground)]"
                      }`}
                    >
                      Incumbent: {inc}
                    </button>
                  ))}
                  {Object.values(filters).some((v) => Array.isArray(v) && v.length > 0) ? (
                    <button
                      type="button"
                      onClick={() => {
                        setFilters({});
                        if (selectedMarketId && typeof window !== "undefined") {
                          window.localStorage.removeItem(`market_filters_${selectedMarketId}`);
                        }
                        if (selectedMarketId) void loadMarketDetail(selectedMarketId, {});
                      }}
                      className="rounded-full px-2.5 py-1 font-medium text-[var(--brand-active)] hover:underline"
                    >
                      Clear filters
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <input
                    type="text"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="h-8 w-14 rounded border border-[var(--line)] px-2 text-center"
                    aria-label="Currency"
                  />
                  <input
                    type="number"
                    value={contractMin}
                    onChange={(e) => setContractMin(e.target.value)}
                    placeholder="Min contract"
                    className="h-8 w-28 rounded border border-[var(--line)] px-2"
                  />
                  <input
                    type="number"
                    value={contractMax}
                    onChange={(e) => setContractMax(e.target.value)}
                    placeholder="Max contract"
                    className="h-8 w-28 rounded border border-[var(--line)] px-2"
                  />
                  <Button variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => void handleSaveSegmentAndRange()}>
                    <Bookmark size={13} /> Save Dynamic Segment
                  </Button>
                </div>
              </div>
            </Card>

            {/* Account List */}
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">
                    Accounts ({marketView.total})
                  </h3>
                  {(() => {
                    const selectable = marketView.rows
                      .filter((r) => r.customerStatus === "prospect")
                      .map((r) => r.accountId);
                    const allSelected =
                      selectable.length > 0 && selectable.every((id) => selectedAccounts.has(id));
                    return (
                      <Button
                        type="button"
                        variant="secondary"
                        className="px-2.5 py-1 text-xs"
                        disabled={selectable.length === 0}
                        onClick={() => {
                          setSelectedAccounts((prev) => {
                            const next = new Set(prev);
                            if (allSelected) {
                              for (const id of selectable) next.delete(id);
                            } else {
                              for (const id of selectable) next.add(id);
                            }
                            return next;
                          });
                        }}
                      >
                        {allSelected ? "Deselect all" : "Select all"}
                      </Button>
                    );
                  })()}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {playbooks.length > 0 ? (
                    <select
                      aria-label="Playbook for research and monitor"
                      title="Playbook used when researching or monitoring selected accounts"
                      value={selectedPlaybookKey}
                      onChange={(e) => setSelectedPlaybookKey(e.target.value)}
                      className="h-8 rounded-lg border border-[var(--line)] bg-white px-2.5 text-xs text-[var(--foreground)]"
                    >
                      {playbooks.map((p) => (
                        <option key={p.id} value={p.templateKey}>
                          Playbook: {p.name}{p.templateKey === activePlaybookKey ? " (active)" : ""}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <Button
                    variant="secondary"
                    className="px-3 py-1.5 text-xs"
                    disabled={selectedAccounts.size === 0 || researchingSelected || sendingMonitor}
                    onClick={() => void handleResearchSelected()}
                  >
                    <Search size={13} />
                    {researchingSelected ? "Queueing…" : `Research ${selectedAccounts.size}`}
                  </Button>
                  <Button
                    variant="primary"
                    className="px-3 py-1.5 text-xs"
                    disabled={selectedAccounts.size === 0 || sendingMonitor || researchingSelected}
                    onClick={() => void handleSendToMonitor()}
                  >
                    <Radio size={13} />
                    {sendingMonitor ? "Sending…" : `Send ${selectedAccounts.size} to Monitor`}
                  </Button>
                </div>
              </div>

              {marketView.rows.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--muted)]">
                  No accounts match the active filters.
                </p>
              ) : (
                <div className="divide-y divide-[var(--line)]">
                  {marketView.rows.map((row) => {
                    const checked = selectedAccounts.has(row.accountId);
                    const disabled = row.customerStatus !== "prospect";
                    return (
                      <div key={row.accountId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <input
                            type="checkbox"
                            disabled={disabled}
                            checked={checked}
                            onChange={() => {
                              setSelectedAccounts((prev) => {
                                const next = new Set(prev);
                                if (next.has(row.accountId)) next.delete(row.accountId);
                                else next.add(row.accountId);
                                return next;
                              });
                            }}
                            className="mt-1 h-4 w-4 accent-[var(--brand)]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/accounts/detail?id=${encodeURIComponent(row.accountId)}`}
                                className="text-sm font-semibold text-[var(--foreground)] hover:underline"
                              >
                                {row.name}
                              </Link>
                              {row.highFit ? (
                                <Badge tone="green">High fit</Badge>
                              ) : row.fitIndustry || row.fitSize ? (
                                <Badge tone="amber">Partial fit</Badge>
                              ) : null}
                              {row.monitored ? <Badge tone="blue">Monitored</Badge> : null}
                              {row.customerStatus !== "prospect" ? (
                                <Badge tone="default">{row.customerStatus}</Badge>
                              ) : null}
                              {row.membershipStatus === "pending_review" ? (
                                <Badge tone="amber">Pending subsidiary review</Badge>
                              ) : null}
                              <span className="text-xs text-[var(--muted)]">
                                {row.country ?? "Unknown location"}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-[var(--muted)]">
                              {row.fitReasons.length > 0 ? row.fitReasons.join(" · ") : "No fit criteria matched"}
                              {row.domain ? ` · ${row.domain}` : ""}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1.5 text-right text-xs text-[var(--muted)]">
                          {row.membershipStatus === "pending_review" && workspaceId ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  await resolveMarketSubsidiary(workspaceId, marketView.market.id, row.accountId, "approve");
                                  await loadMarketDetail(marketView.market.id, filters, marketView.page);
                                }}
                                className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-800"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await resolveMarketSubsidiary(workspaceId, marketView.market.id, row.accountId, "reject");
                                  await loadMarketDetail(marketView.market.id, filters, marketView.page);
                                }}
                                className="rounded border border-[var(--line)] bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)] hover:bg-slate-50"
                              >
                                Exclude
                              </button>
                            </div>
                          ) : null}
                          {row.sourceFreshness ? <div>Updated {formatDate(row.sourceFreshness)}</div> : null}
                          {row.lastEventAt ? <div>Last event {formatDate(row.lastEventAt)}</div> : null}
                          {row.ownerUserId ? <div>Owner: {row.ownerName ?? row.ownerUserId}</div> : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {marketView.total > marketView.pageSize ? (
                <div className="mt-3 flex items-center justify-between border-t border-[var(--line)] pt-3 text-xs text-[var(--muted)]">
                  <span>
                    Page {marketView.page} of {Math.ceil(marketView.total / marketView.pageSize)} ({marketView.total}{" "}
                    accounts)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      className="px-2.5 py-1.5 text-xs"
                      disabled={marketView.page <= 1}
                      onClick={() => void loadMarketDetail(marketView.market.id, filters, marketView.page - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      className="px-2.5 py-1.5 text-xs"
                      disabled={marketView.page >= Math.ceil(marketView.total / marketView.pageSize)}
                      onClick={() => void loadMarketDetail(marketView.market.id, filters, marketView.page + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              ) : null}
            </Card>
          </>
        )}

        {/* New Market Map Modal */}
        <Modal
          open={builderOpen}
          onClose={() => {
            setBuilderOpen(false);
            setModalError(null);
            setModalFailedJobId(null);
          }}
          title="Define & Preview Market Map"
          size="lg"
        >
          <div className="space-y-4">
            <p className="rounded-lg border border-[var(--line)] bg-[var(--soft)] px-3 py-2 text-xs text-[var(--muted)]">
              Enter any product, offer, or website you want to map—this stays separate from your main onboarding profile so
              you can explore specific products, campaigns, or regions.
            </p>
            {modalError ? <ErrorState message={modalError} /> : null}
            {modalFailedJobId ? (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  className="px-3 py-1.5 text-xs"
                  disabled={retryingJob}
                  onClick={() => void handleRetryJob(modalFailedJobId, true)}
                >
                  <RotateCcw size={13} />
                  {retryingJob ? "Retrying…" : "Retry failed job"}
                </Button>
              </div>
            ) : null}
            <form onSubmit={handlePreviewMarket} className="space-y-3">
              <div className="grid gap-3 md:grid-cols-2">
                <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                  What You Sell (Offer Description) *
                  <input
                    type="text"
                    value={offerInput}
                    onChange={(e) => setOfferInput(e.target.value)}
                    placeholder="e.g. Enterprise network upgrade for UK manufacturers"
                    className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                  />
                  <span className="block text-[11px] font-normal text-[var(--muted)]">
                    Describe the product or service your team is selling.
                  </span>
                </label>
                <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                  Your Website URL (optional)
                  <input
                    type="text"
                    value={websiteInput}
                    onChange={(e) => setWebsiteInput(e.target.value)}
                    placeholder="https://insyderlabs.com"
                    className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                  />
                  <span className="block text-[11px] font-normal text-[var(--muted)]">
                    Your company or product site so AI can suggest target buyers.
                  </span>
                </label>
              </div>
              <div className="flex justify-end">
                <Button type="submit" variant="secondary" disabled={previewing}>
                  <Search size={13} /> {previewing ? "Previewing…" : "Preview Criteria & Cost"}
                </Button>
              </div>
            </form>

            {criteria && previewToken ? (
              <form onSubmit={handleCreateMarket} className="space-y-3 border-t border-[var(--line)] pt-3">
                <label className="block space-y-1 text-xs font-medium text-[var(--muted)]">
                  Offer (editable) *
                  <input
                    type="text"
                    required
                    value={criteria.offer}
                    onChange={(e) => setCriteria({ ...criteria, offer: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                  />
                </label>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Market Name *
                    <input
                      type="text"
                      required
                      value={marketName}
                      onChange={(e) => setMarketName(e.target.value)}
                      className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Cost Ceiling (Estimated: {estimatedUnits} unit(s))
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={costCeiling}
                      onChange={(e) => setCostCeiling(Number(e.target.value))}
                      className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                    />
                  </label>
                </div>

                <div className="grid gap-3 md:grid-cols-3">
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Target Industries *
                    <input
                      type="text"
                      required
                      value={criteriaText.industries}
                      onChange={(e) => setCriteriaText({ ...criteriaText, industries: e.target.value })}
                      className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-xs text-[var(--foreground)]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Countries (ISO) *
                    <input
                      type="text"
                      required
                      value={criteriaText.countries}
                      onChange={(e) => setCriteriaText({ ...criteriaText, countries: e.target.value })}
                      className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-xs text-[var(--foreground)]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Size Bands *
                    <input
                      type="text"
                      required
                      value={criteriaText.sizeBands}
                      onChange={(e) => setCriteriaText({ ...criteriaText, sizeBands: e.target.value })}
                      className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-xs text-[var(--foreground)]"
                    />
                  </label>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Products (optional, comma-separated)
                    <input
                      type="text"
                      value={criteriaText.products}
                      onChange={(e) => setCriteriaText({ ...criteriaText, products: e.target.value })}
                      placeholder="e.g. SD-WAN, Cloud Connectivity"
                      className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-xs text-[var(--foreground)]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Relevant Technologies (optional, comma-separated)
                    <input
                      type="text"
                      value={criteriaText.technologies}
                      onChange={(e) => setCriteriaText({ ...criteriaText, technologies: e.target.value })}
                      placeholder="e.g. Cisco, AWS, Kubernetes"
                      className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-xs text-[var(--foreground)]"
                    />
                  </label>
                </div>

                <div className="rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/35 p-3 text-xs">
                  <label className="flex cursor-pointer items-center gap-2 font-medium text-[var(--foreground)]">
                    <Upload size={14} /> Optional CSV Upload (company, domain, country)
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={(e) => void handleCsvFile(e.target.files?.[0] ?? null)}
                      className="text-xs"
                    />
                  </label>
                  {csvPreview ? (
                    <div className="mt-2 space-y-2">
                      <div className="flex flex-wrap gap-3 text-[11px] text-[var(--muted)]">
                        <span>Additions: {csvPreview.additions.length}</span>
                        <span>Duplicates: {csvPreview.duplicates.length}</span>
                        <span>Exclusions: {csvPreview.exclusions.length}</span>
                        <span>Row errors: {csvPreview.rowErrors.length}</span>
                        <span>Ambiguous subsidiaries: {csvPreview.ambiguousSubsidiaries.length}</span>
                      </div>
                      {csvPreview.rowErrors.length > 0 ? (
                        <div className="max-h-28 space-y-1 overflow-y-auto rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-900">
                          <p className="font-semibold">Row Errors ({csvPreview.rowErrors.length}):</p>
                          {csvPreview.rowErrors.map((err, idx) => (
                            <div key={idx}>
                              Row {err.row} ({err.company || "unnamed"}): {err.message}
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {csvPreview.duplicates.length > 0 ? (
                        <div className="max-h-28 space-y-1 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-800">
                          <p className="font-semibold">Duplicates ({csvPreview.duplicates.length}):</p>
                          {csvPreview.duplicates.map((dup, idx) => (
                            <div key={idx}>
                              <strong>{dup.company}</strong> ({dup.domain ?? "no domain"}) — {dup.reason}
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {csvPreview.exclusions.length > 0 ? (
                        <div className="max-h-28 space-y-1 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-800">
                          <p className="font-semibold">Exclusions ({csvPreview.exclusions.length}):</p>
                          {csvPreview.exclusions.map((exc, idx) => (
                            <div key={idx}>
                              <strong>{exc.company}</strong> ({exc.domain ?? "no domain"}) — {exc.reason}
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {csvPreview.ambiguousSubsidiaries.length > 0 ? (
                        <div className="space-y-1.5 rounded border border-amber-200 bg-amber-50 p-2 text-[11px]">
                          <p className="font-semibold text-amber-900">
                            Resolve Ambiguous Subsidiaries:
                          </p>
                          {csvPreview.ambiguousSubsidiaries.map((sub, idx) => {
                            const k = `${sub.company}-${idx}`;
                            const included = Boolean(approvedSubsidiaries[k]);
                            return (
                              <div key={k} className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-amber-950">
                                  <strong>{sub.company}</strong> ({sub.domain ?? "no domain"}) — {sub.reason}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setApprovedSubsidiaries((prev) => ({ ...prev, [k]: !prev[k] }))
                                  }
                                  className={`rounded px-2 py-0.5 font-medium ${
                                    included
                                      ? "bg-emerald-700 text-white"
                                      : "border border-amber-400 bg-white text-amber-900"
                                  }`}
                                >
                                  {included ? "Included as separate" : "Include as separate"}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="flex justify-end gap-2 border-t border-[var(--line)] pt-3">
                  <Button type="button" variant="secondary" onClick={() => setBuilderOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" disabled={creatingMarket}>
                    <Check size={14} /> {creatingMarket ? "Creating…" : "Confirm & Build Market Map"}
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        </Modal>
      </div>
      )}
    </RequireCap>
  );
}
