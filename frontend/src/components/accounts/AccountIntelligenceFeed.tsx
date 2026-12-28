"use client";

import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  Banknote,
  BookOpenCheck,
  Building2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  Layers,
  LayoutList,
  Radio,
  RadioTower,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Target,
  TrendingUp,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { PortalLink as Link } from "@/components/layout/PortalLink";
import type { Account, PipelineRow } from "@/lib/api/accounts";
import type { ChangeEvent } from "@/lib/api/monitors";
import type { PlaybookView } from "@/lib/api/playbooks";
import { formatMoney, OPPORTUNITY_STAGE_LABELS } from "@/lib/api/opportunities";
import { humanize } from "@/components/ui/Field";
import { usePagination } from "@/components/ui/Pagination";
import { canQueueResearch } from "@/components/accounts/AccountTable";
import { ago, Panel } from "@/components/accounts/AccountOverview";
import { AccountLogo } from "@/components/accounts/AccountLogo";

/** Priority 70+ (or accepted by sales) counts as Tier 1 */
export const isTier1 = (a: Account) => (a.fitScore ?? 0) >= 70 || a.acceptanceState === "accepted";

type FilterTab = "all" | "tier1" | "tier2" | "researched" | "accepted";

const SOURCE_LABELS: Record<string, string> = {
  import: "CSV import",
  discovery: "Discovered",
  manual: "Added by hand",
};

function statusLine(a: Account): { label: string; text: string; live: boolean } {
  if (a.whyNowText) return { label: "Buying signal:", text: a.whyNowText, live: true };
  switch (a.researchState) {
    case "researching":
      return { label: "Research running:", text: "searching public sources for buying signals…", live: true };
    case "researched":
      return { label: "Researched:", text: "open the account brief to review the sources found.", live: false };
    case "failed":
      return { label: "Research failed:", text: "run it again from the account brief.", live: false };
    default:
      return { label: "Not researched yet:", text: "queue research to look for buying signals.", live: false };
  }
}

function Kpi({
  label,
  Icon,
  tone,
  value,
  children,
}: {
  label: string;
  Icon: LucideIcon;
  tone: string;
  value: ReactNode;
  children: ReactNode;
}) {
  return (
    <Panel className="!p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="pt-1 text-[11.5px] font-bold uppercase tracking-[0.1em] text-[var(--plum)]">{label}</p>
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] ${tone}`}>
          <Icon size={19} strokeWidth={1.9} aria-hidden />
        </span>
      </div>
      <p className="mt-1 truncate text-[30px] font-bold leading-none tracking-[-0.03em] 2xl:text-[36px]" title={typeof value === "string" ? value : undefined}>{value}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13.5px] text-[var(--plum)]">{children}</div>
    </Panel>
  );
}

/** Intent score with a ring that fills to the score; red from 70 up */
function ScoreBadge({ score }: { score: number | null }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  const high = score != null && score >= 70;
  return (
    <div className="flex shrink-0 items-center gap-2.5 rounded-[14px] bg-[#f6f5fc] py-1.5 pl-3.5 pr-2">
      <span className="text-right leading-tight">
        <span className="block text-[10.5px] font-bold uppercase tracking-[0.1em] text-[var(--plum)]">Intent score</span>
        <span className="block text-[18px] font-bold">
          {score ?? "—"}
          <span className="text-[14px] font-normal text-[var(--plum)]"> /100</span>
        </span>
      </span>
      <span className="relative flex h-10 w-10 items-center justify-center" aria-hidden>
        <svg viewBox="0 0 36 36" className="absolute inset-0 h-10 w-10 -rotate-90">
          <circle cx="18" cy="18" r={r} fill="none" stroke="#e6e3f0" strokeWidth="3" />
          {score != null ? (
            <circle
              cx="18"
              cy="18"
              r={r}
              fill="none"
              stroke={high ? "var(--brand)" : "#a99bb8"}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={c * (1 - Math.min(100, Math.max(0, score)) / 100)}
            />
          ) : null}
        </svg>
        <Zap size={15} className={high ? "text-[var(--brand-text)]" : "text-[var(--plum-muted)]"} />
      </span>
    </div>
  );
}

const chip = "inline-flex items-center gap-1.5 rounded-lg bg-[var(--lilac)] px-2 py-0.5 text-[13px] font-semibold";

/** One playbook's accounts, collapsible, 10 cards per page */
function PlaybookGroupSection({
  groupKey,
  groupAccounts,
  isExpanded,
  onToggle,
  playbook,
  selection,
  onToggleSelection,
  renderCard,
}: {
  groupKey: string;
  groupAccounts: Account[];
  isExpanded: boolean;
  onToggle: () => void;
  playbook?: PlaybookView;
  selection?: { selected: string[]; onChange: (ids: string[]) => void };
  onToggleSelection: () => void;
  renderCard: (acc: Account, opts?: { hidePlaybookBadge?: boolean }) => ReactNode;
}) {
  const { pageItems, pager } = usePagination(groupAccounts, 10);
  const title = playbook
    ? playbook.name
    : groupKey === "unassigned"
      ? "General / Unassigned"
      : humanize(groupKey.replace(/^custom_/, ""));
  const desc = playbook?.rules?.description;
  const tier1Count = groupAccounts.filter(isTier1).length;
  const eligible = groupAccounts.filter(canQueueResearch).map((a) => a.id);
  const allSelected = eligible.length > 0 && eligible.every((id) => selection?.selected.includes(id));

  return (
    <div className="rounded-[20px] border border-[var(--card-line)] bg-white/60 p-4 shadow-[var(--card-shadow)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isExpanded}
          className="flex items-center gap-2.5 text-left transition hover:opacity-80"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--brand-tint)] text-[var(--brand-active)]">
            {isExpanded ? <ChevronDown size={17} aria-hidden /> : <ChevronRight size={17} aria-hidden />}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[18px] font-bold tracking-[-0.02em] text-[var(--foreground)]">{title}</h3>
              <span className="rounded-full bg-[var(--lilac)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--foreground)]">
                {groupAccounts.length} {groupAccounts.length === 1 ? "account" : "accounts"}
              </span>
              {tier1Count ? (
                <span className="rounded-full bg-[var(--brand-tint)] px-2 py-0.5 text-[11.5px] font-bold text-[var(--brand-active)]">
                  {tier1Count} Tier 1
                </span>
              ) : null}
            </div>
            {desc ? <p className="mt-0.5 text-[13.5px] text-[var(--plum)]">{desc}</p> : null}
            {groupKey === "unassigned" && !desc ? (
              <p className="mt-0.5 text-[13px] italic text-[var(--plum-muted)]">
                These accounts aren&apos;t linked to a playbook yet. Research them to assign one.
              </p>
            ) : null}
          </div>
        </button>

        {selection && eligible.length ? (
          <button
            type="button"
            onClick={onToggleSelection}
            className={`inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[12.5px] font-medium transition ${
              allSelected
                ? "bg-[var(--brand-tint)] font-semibold text-[var(--brand-active)]"
                : "bg-[var(--soft)] text-[var(--plum)] hover:bg-[var(--lilac)]"
            }`}
          >
            {allSelected ? "Unselect playbook" : `Select all in playbook (${eligible.length})`}
          </button>
        ) : null}
      </div>

      {isExpanded ? (
        <div className="mt-3 space-y-4 border-t border-[var(--line)] pt-4">
          {pageItems.map((acc) => renderCard(acc, { hidePlaybookBadge: true }))}
          {pager}
        </div>
      ) : null}
    </div>
  );
}

/** One monitor finding: opens its account, or the source when it isn't about one of our accounts */
function SignalLogItem({ event, last }: { event: ChangeEvent; last: boolean }) {
  const detail = event.detail?.replace(/\s*\bSource: \S+\s*$/i, "").trim();
  const body = (
    <>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--lilac)] text-[var(--plum)]">
        <Radio size={15} aria-hidden />
      </span>
      <span className="block min-w-0 flex-1">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 text-[13px] font-semibold text-[var(--brand-active)]">{event.companyName ?? "Market news"}</span>
          <span className="shrink-0 text-[13px] text-[var(--plum)]">{ago(event.discoveredAt)}</span>
        </span>
        <span className="mt-0.5 block text-[16px] font-semibold leading-snug group-hover:text-[var(--brand-active)]">{event.title}</span>
        {detail ? <span className="mt-1 line-clamp-3 text-[14.5px] leading-relaxed text-[var(--plum)]">{detail}</span> : null}
        <span className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px]">
          {event.material ? (
            <span className="inline-flex rounded-md bg-[var(--brand-tint)] px-2 py-0.5 text-[11.5px] font-bold uppercase tracking-[0.06em] text-[var(--brand-active)]">
              Material change
            </span>
          ) : null}
          {event.account ? (
            <span className="inline-flex items-center gap-1 font-medium text-[var(--plum)]">
              Open account <ArrowRight size={13} aria-hidden />
            </span>
          ) : event.sourceUrl ? (
            <span className="inline-flex items-center gap-1 font-medium text-[var(--plum)]">
              Open source <ExternalLink size={13} aria-hidden />
            </span>
          ) : null}
        </span>
      </span>
    </>
  );
  const box = "group relative flex gap-4 rounded-[12px]";
  return (
    <li className="relative pb-5 last:pb-0">
      {last ? null : <span className="absolute left-[15px] top-9 h-[calc(100%-28px)] w-px bg-[var(--line)]" aria-hidden />}
      {event.account ? (
        <Link href={`/accounts/detail?id=${event.account.id}`} className={box}>
          {body}
        </Link>
      ) : event.sourceUrl ? (
        <a href={event.sourceUrl} target="_blank" rel="noopener noreferrer" className={box}>
          {body}
        </a>
      ) : (
        <div className="relative flex gap-4">{body}</div>
      )}
    </li>
  );
}

export function AccountIntelligenceFeed({
  accounts,
  selection,
  pipelineRows = [],
  changeEvents = [],
  playbooks = [],
  crmName,
  crmConnected = false,
  canSendToCrm = false,
  workspaceName = "Workspace",
  filters,
  filtersActive = 0,
}: {
  accounts: Account[];
  selection?: { selected: string[]; onChange: (ids: string[]) => void };
  pipelineRows?: PipelineRow[];
  changeEvents?: ChangeEvent[];
  /** Playbooks of the workspace, to group the accounts by */
  playbooks?: PlaybookView[];
  crmName?: string;
  crmConnected?: boolean;
  /** May this member send accounts to the CRM (tenant admin) */
  canSendToCrm?: boolean;
  workspaceName?: string;
  /** Extra filters, shown under the search bar when the filter button is on */
  filters?: ReactNode;
  filtersActive?: number;
}) {
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showFilters, setShowFilters] = useState(filtersActive > 0);
  const [groupByPlaybook, setGroupByPlaybook] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const playbookMap = new Map(playbooks.map((pb) => [pb.templateKey, pb]));
  const playbookName = (key: string | null | undefined) =>
    key ? (playbookMap.get(key)?.name ?? humanize(key.replace(/^custom_/, ""))) : null;

  // Pipeline: deals recorded on these accounts
  const deals = pipelineRows.filter((r) => r.opportunity);
  const valued = deals.filter((r) => r.opportunity?.valueAmount != null);
  const currency = valued[0]?.opportunity?.currency ?? "GBP";
  const pipelineValue = valued
    .filter((r) => r.opportunity!.currency === currency)
    .reduce((sum, r) => sum + (r.opportunity!.valueAmount ?? 0), 0);
  const pipelineByAccount = new Map(pipelineRows.map((r) => [r.accountId, r]));

  const tier1 = accounts.filter(isTier1);
  const tier2 = accounts.filter((a) => !isTier1(a));
  const researched = accounts.filter((a) => a.researchState === "researched");
  const accepted = accounts.filter((a) => a.acceptanceState === "accepted");
  const updatedThisWeek = accounts.filter((a) => Date.now() - new Date(a.updatedAt).getTime() < 7 * 86_400_000).length;
  const qualified = accounts.filter((a) => a.researchState === "researched" || a.acceptanceState === "accepted").length;
  const coverage = accounts.length ? Math.round((qualified / accounts.length) * 100) : 0;
  const recentChanges = changeEvents.filter((e) => Date.now() - new Date(e.discoveredAt).getTime() < 30 * 86_400_000);

  const q = searchQuery.trim().toLowerCase();
  const filtered = accounts.filter((a) => {
    if (q && ![a.name, a.domain, a.country, a.companySummary].some((v) => v?.toLowerCase().includes(q))) return false;
    if (filterTab === "tier1") return isTier1(a);
    if (filterTab === "tier2") return !isTier1(a);
    if (filterTab === "researched") return a.researchState === "researched";
    if (filterTab === "accepted") return a.acceptanceState === "accepted";
    return true;
  });

  // Accounts grouped by playbook: the workspace's playbooks in their order, then others, unassigned last
  const groupsMap = new Map<string, Account[]>();
  for (const acc of filtered) {
    const key = acc.playbookTemplateKey || "unassigned";
    groupsMap.set(key, [...(groupsMap.get(key) ?? []), acc]);
  }
  const groupKeys = [
    ...playbooks.map((pb) => pb.templateKey).filter((k) => groupsMap.has(k)),
    ...[...groupsMap.keys()].filter((k) => k !== "unassigned" && !playbookMap.has(k)),
    ...(groupsMap.has("unassigned") ? ["unassigned"] : []),
  ];
  const toggleGroup = (key: string) => setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  const expandAll = () => setExpandedGroups(Object.fromEntries(groupKeys.map((k) => [k, true])));
  const collapseAll = () => setExpandedGroups({});
  const toggleGroupSelection = (groupAccounts: Account[]) => {
    if (!selection) return;
    const eligible = groupAccounts.filter(canQueueResearch).map((a) => a.id);
    if (!eligible.length) return;
    const allOn = eligible.every((id) => selection.selected.includes(id));
    selection.onChange(
      allOn ? selection.selected.filter((id) => !eligible.includes(id)) : [...new Set([...selection.selected, ...eligible])],
    );
  };

  const { pageItems, pager, topRef } = usePagination(filtered, 10);

  const pageIds = pageItems.filter(canQueueResearch).map((a) => a.id);
  const pageAllOn = pageIds.length > 0 && pageIds.every((id) => selection?.selected.includes(id));
  const togglePageAll = () => {
    if (!selection) return;
    selection.onChange(
      pageAllOn
        ? selection.selected.filter((id) => !pageIds.includes(id))
        : [...new Set([...selection.selected, ...pageIds])],
    );
  };
  const toggleOne = (id: string) => {
    if (!selection) return;
    selection.onChange(
      selection.selected.includes(id) ? selection.selected.filter((x) => x !== id) : [...selection.selected, id],
    );
  };

  const tabs: Array<{ key: FilterTab; label: string; count: number }> = [
    { key: "all", label: "All accounts", count: accounts.length },
    { key: "tier1", label: "Tier 1", count: tier1.length },
    { key: "tier2", label: "Tier 2", count: tier2.length },
    { key: "researched", label: "Researched", count: researched.length },
    { key: "accepted", label: "Sales accepted", count: accepted.length },
  ];

  const renderCard = (acc: Account, opts?: { hidePlaybookBadge?: boolean }) => {
    const selected = selection?.selected.includes(acc.id) ?? false;
    const canQueue = canQueueResearch(acc);
    const deal = pipelineByAccount.get(acc.id)?.opportunity;
    const status = statusLine(acc);
    const tier1Acc = isTier1(acc);
    const source = acc.source === "crm_import" ? `From ${crmName ?? "CRM"}` : (SOURCE_LABELS[acc.source] ?? humanize(acc.source));
    const meta = [acc.country, `Updated ${ago(acc.updatedAt)}`].filter(Boolean);
    const tag = "rounded-md bg-[#f3f2fb] px-2 py-0.5 text-[12.5px] font-medium text-[var(--plum)]";
    const pbName = opts?.hidePlaybookBadge ? null : playbookName(acc.playbookTemplateKey);
    return (
      <div
        key={acc.id}
        className={`rounded-[18px] border bg-white p-4 shadow-[var(--card-shadow)] transition hover:shadow-[0_12px_32px_rgba(13,27,42,0.09)] sm:p-5 ${
          selected ? "border-[var(--brand)] ring-2 ring-[var(--brand-tint)]" : "border-[var(--card-line)]"
        }`}
      >
        <div className="flex items-start gap-3.5">
          {selection ? (
            <input
              type="checkbox"
              aria-label={`Select ${acc.name}`}
              checked={selected}
              disabled={!canQueue}
              title={canQueue ? undefined : "Already being researched"}
              onChange={() => toggleOne(acc.id)}
              className="mt-6 h-4 w-4 shrink-0 cursor-pointer accent-[var(--brand)] disabled:cursor-not-allowed"
            />
          ) : null}
          <AccountLogo name={acc.name} logoUrl={acc.logoUrl} tile="h-14 w-14 rounded-[14px] text-[17px]" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                href={`/accounts/detail?id=${acc.id}`}
                className="mr-1 truncate text-[19px] font-bold tracking-[-0.02em] hover:text-[var(--brand-active)]"
              >
                {acc.name}
              </Link>
              <span
                className={`rounded-md px-2 py-0.5 text-[12.5px] font-semibold ${
                  tier1Acc ? "bg-[#e6e3f7] text-[var(--foreground)]" : "bg-[#f3f2fb] text-[var(--plum)]"
                }`}
              >
                {tier1Acc ? "Tier 1" : "Tier 2"}
              </span>
              {/* Playbook badge in the flat view only: inside a playbook group it would repeat the heading */}
              {pbName ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--brand-tint)] px-2 py-0.5 text-[12px] font-semibold text-[var(--brand-active)]">
                  <BookOpenCheck size={12} className="shrink-0" aria-hidden />
                  {pbName}
                </span>
              ) : null}
              <span className={tag}>{source}</span>
              <span className={tag}>{humanize(acc.acceptanceState)}</span>
              {/* Once sales accepted it, "Accepted" says enough */}
              {acc.assignedToName && acc.acceptanceState !== "accepted" ? (
                <span className="rounded-md bg-[var(--badge-blue-bg)] px-2 py-0.5 text-[12.5px] font-medium text-[var(--badge-blue-fg)]">
                  Assigned to {acc.assignedToName}
                </span>
              ) : null}
              {deal ? (
                <span className="rounded-md bg-[var(--badge-green-bg)] px-2 py-0.5 text-[12.5px] font-medium text-[var(--badge-green-fg)]">
                  {OPPORTUNITY_STAGE_LABELS[deal.stage]}
                  {deal.valueAmount != null ? ` · ${formatMoney(deal.valueAmount, deal.currency)}` : ""}
                </span>
              ) : null}
            </div>
            <p className="mt-1 truncate text-[14px] text-[var(--plum)]">
              {acc.domain ? (
                <>
                  <a
                    href={`https://${acc.domain}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Open ${acc.domain} in a new tab`}
                    className="font-medium text-[var(--brand-active)] hover:underline"
                  >
                    {acc.domain}
                  </a>
                  {meta.length ? " • " : ""}
                </>
              ) : null}
              {meta.join(" • ")}
            </p>
          </div>
          <ScoreBadge score={acc.fitScore} />
        </div>

        {/* Company overview: one sentence on what the company does */}
        {acc.companySummary ? (
          <div className="mt-3 w-full rounded-[14px] border border-[var(--card-line)] bg-[var(--soft)] px-4 py-2.5">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--plum)]">Company overview</span>
            <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--foreground)]" title={acc.companySummary}>
              {acc.companySummary}
            </p>
          </div>
        ) : (
          <div className="mt-3 flex w-full flex-wrap items-center justify-between gap-2 rounded-[14px] border border-dashed border-[var(--card-line)] px-4 py-2 text-[12.5px] text-[var(--plum-muted)]">
            <span className="flex items-center gap-2">
              <span className="rounded bg-[var(--lilac)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--plum)]">
                Company overview
              </span>
              <span className="italic">Not generated yet</span>
            </span>
            <Link
              href={`/accounts/detail?id=${acc.id}`}
              className="inline-flex items-center gap-1 font-medium text-[var(--brand-active)] hover:underline"
            >
              Run research &rarr;
            </Link>
          </div>
        )}

        <p className="mt-3.5 flex gap-2.5 rounded-[12px] bg-[#f6f5fc] px-4 py-2.5 text-[14px] leading-relaxed">
          <span
            className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${status.live ? "bg-[var(--brand)]" : "bg-[#B8C3CF]"}`}
            aria-hidden
          />
          <span className="min-w-0 line-clamp-2">
            <span className={`font-semibold ${status.live ? "text-[var(--brand-active)]" : "text-[var(--foreground)]"}`}>
              {status.label}
            </span>{" "}
            {status.text}
          </span>
        </p>

        <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
          <Link
            href={`/accounts/detail?id=${acc.id}`}
            className="inline-flex items-center rounded-[12px] bg-[#e9e8fb] px-4 py-2 text-[14px] font-medium text-[var(--foreground)] transition hover:brightness-[0.97]"
          >
            View account brief
          </Link>
          {crmConnected && crmName && canSendToCrm && acc.acceptanceState === "accepted" ? (
            <Link
              href={`/accounts/detail?id=${acc.id}&tab=workflow&step=sell`}
              className="inline-flex items-center gap-2 rounded-[12px] bg-[#f6f5fc] px-4 py-2 text-[14px] font-medium text-[var(--foreground)] transition hover:text-[var(--brand-active)]"
            >
              <RefreshCw size={15} className="text-[var(--brand-active)]" aria-hidden />
              Send to {crmName}
            </Link>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="w-full min-w-0 max-w-full space-y-6">
      {/* KPI cards */}
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
        <Kpi label="Total accounts" Icon={Building2} tone="bg-[var(--lilac)] text-[var(--link)]" value={accounts.length}>
          {updatedThisWeek ? (
            <span className={`${chip} text-[var(--foreground)]`}>
              <TrendingUp size={15} className="text-[var(--badge-green-fg)]" aria-hidden /> {updatedThisWeek} updated this week
            </span>
          ) : null}
          <span>{crmConnected && crmName ? `CRM: ${crmName}` : "In this workspace"}</span>
        </Kpi>
        <Kpi label="High intent tier 1" Icon={Target} tone="bg-[var(--brand-tint)] text-[var(--brand-active)]" value={tier1.length}>
          {tier1.length ? (
            <>
              <span className={`${chip} text-[var(--brand-active)]`}>
                <span className="h-2 w-2 rounded-full bg-[var(--brand)]" aria-hidden /> Priority 70+ or accepted
              </span>
              <span>Top priority</span>
            </>
          ) : (
            <span>Run research to score accounts</span>
          )}
        </Kpi>
        <Kpi label="Monitored changes" Icon={RadioTower} tone="bg-[var(--lilac)] text-[#7c3aed]" value={recentChanges.length}>
          <span className={`${chip} text-[var(--foreground)]`}>
            <Radio size={15} className="text-[var(--brand-active)]" aria-hidden />
            {recentChanges.filter((e) => e.material).length} material
          </span>
          <span>Found by monitors in the last 30 days</span>
        </Kpi>
        <Kpi
          label="Open pipeline value"
          Icon={Banknote}
          tone="bg-[var(--badge-green-bg)] text-[var(--badge-green-fg)]"
          value={valued.length ? formatMoney(pipelineValue, currency) : "—"}
        >
          <span className={`${chip} text-[var(--foreground)]`}>
            <span className="h-2 w-2 rounded-full bg-[var(--brand)]" aria-hidden />
            {deals.length} {deals.length === 1 ? "deal" : "deals"}
          </span>
          <span>{deals.length ? "Recorded after outreach" : "No deals recorded yet"}</span>
        </Kpi>
      </div>

      {/* Tabs + search */}
      <div className="rounded-[20px] border border-[var(--card-line)] bg-white p-2 shadow-[var(--card-shadow)]">
        <div className="flex flex-col gap-3 2xl:flex-row 2xl:items-center 2xl:justify-between">
          <div role="tablist" aria-label="Account lists" className="flex min-w-0 gap-1 overflow-x-auto pb-1 2xl:pb-0">
            {tabs.map((t) => {
              const active = t.key === filterTab;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilterTab(t.key)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-[14px] px-4 py-2.5 text-[15.5px] font-medium transition ${
                    active ? "bg-[var(--brand)] text-[var(--on-brand)] shadow-[0_4px_12px_rgba(13,27,42,0.25)]" : "text-[var(--plum)] hover:bg-[var(--lilac)]"
                  }`}
                >
                  {t.label}
                  <span
                    className={`rounded-full px-2 py-0.5 text-[12.5px] font-semibold ${
                      active ? "bg-white/20 text-white" : "bg-[var(--lilac)] text-[var(--foreground)]"
                    }`}
                  >
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex min-w-0 items-center gap-2 2xl:max-w-xl 2xl:flex-1">
            <label className="relative min-w-[180px] flex-1">
              <span className="sr-only">Filter accounts</span>
              <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--plum-muted)]" aria-hidden />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter company, domain, country…"
                className="w-full rounded-[14px] bg-[var(--soft)] py-3 pl-11 pr-4 text-[15px] text-[var(--foreground)] outline-none placeholder:text-[var(--plum-muted)] focus:ring-2 focus:ring-[var(--brand-tint)]"
              />
            </label>
            {/* View: one flat list, or grouped by playbook */}
            <div role="group" aria-label="View" className="flex shrink-0 items-center rounded-[12px] border border-[var(--card-line)] bg-[var(--soft)] p-1">
              {(
                [
                  [false, "Flat", LayoutList, "View accounts in a single list"],
                  [true, "By playbook", Layers, "Group accounts by playbook"],
                ] as const
              ).map(([grouped, label, Icon, title]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={groupByPlaybook === grouped}
                  onClick={() => setGroupByPlaybook(grouped)}
                  title={title}
                  className={`flex items-center gap-1.5 rounded-[9px] px-3 py-2 text-[13px] font-medium transition ${
                    groupByPlaybook === grouped
                      ? "bg-white font-semibold text-[var(--foreground)] shadow-[0_2px_8px_rgba(0,0,0,0.08)]"
                      : "text-[var(--plum)] hover:text-[var(--foreground)]"
                  }`}
                >
                  <Icon size={15} aria-hidden />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>
            {filters ? (
              <button
                type="button"
                aria-label="More filters"
                aria-expanded={showFilters}
                onClick={() => setShowFilters((s) => !s)}
                className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] transition ${
                  showFilters ? "bg-[var(--brand-tint)] text-[var(--brand-active)]" : "bg-[var(--soft)] text-[var(--plum)] hover:bg-[var(--lilac)]"
                }`}
              >
                <SlidersHorizontal size={19} aria-hidden />
                {filtersActive ? (
                  <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--brand)] px-1 text-[11px] font-bold text-[var(--on-brand)]">
                    {filtersActive}
                  </span>
                ) : null}
              </button>
            ) : null}
          </div>
        </div>
        {filters && showFilters ? <div className="border-t border-[var(--line)] px-3 pb-2 pt-4">{filters}</div> : null}
      </div>

      {/* Feed + side column */}
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div ref={topRef} className="min-w-0 scroll-mt-24 space-y-5">
          {selection && !groupByPlaybook && pageItems.length ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-white/80 px-5 py-3 text-[14px] text-[var(--plum)] shadow-[var(--card-shadow)]">
              <label className="flex cursor-pointer select-none items-center gap-3 font-semibold text-[var(--foreground)]">
                <input
                  type="checkbox"
                  checked={pageAllOn}
                  disabled={!pageIds.length}
                  onChange={togglePageAll}
                  className="h-4 w-4 cursor-pointer accent-[var(--brand)]"
                />
                Select all on this page ({pageItems.length})
              </label>
              {selection.selected.length ? (
                <span className="font-semibold text-[var(--brand-active)]">
                  {selection.selected.length} {selection.selected.length === 1 ? "account" : "accounts"} selected
                </span>
              ) : (
                <span className="hidden sm:inline">Tick accounts to research them in one go</span>
              )}
            </div>
          ) : null}

          {!filtered.length ? (
            <Panel className="text-center">
              <p className="text-[17px] font-semibold">No accounts match</p>
              <p className="mt-1 text-[15px] text-[var(--plum)]">Clear the search or pick another tab.</p>
            </Panel>
          ) : null}

          {groupByPlaybook ? (
            <div className="space-y-4">
              {groupKeys.length && filtered.length ? (
                <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-[13.5px] text-[var(--plum)]">
                  <span>
                    Grouped by playbook ·{" "}
                    <strong className="font-semibold text-[var(--foreground)]">
                      {groupKeys.length} {groupKeys.length === 1 ? "playbook" : "playbooks"}
                    </strong>
                  </span>
                  {groupKeys.length > 1 ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={expandAll}
                        className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--card-line)] bg-white px-2.5 py-1 text-[12px] font-medium text-[var(--foreground)] shadow-sm transition hover:bg-[var(--lilac)]"
                      >
                        <ChevronsUpDown size={13} aria-hidden />
                        Expand all
                      </button>
                      <button
                        type="button"
                        onClick={collapseAll}
                        className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--card-line)] bg-white px-2.5 py-1 text-[12px] font-medium text-[var(--foreground)] shadow-sm transition hover:bg-[var(--lilac)]"
                      >
                        <ChevronsDownUp size={13} aria-hidden />
                        Collapse all
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {groupKeys.map((key) => (
                <PlaybookGroupSection
                  key={key}
                  groupKey={key}
                  groupAccounts={groupsMap.get(key) ?? []}
                  isExpanded={Boolean(expandedGroups[key])}
                  onToggle={() => toggleGroup(key)}
                  playbook={playbookMap.get(key)}
                  selection={selection}
                  onToggleSelection={() => toggleGroupSelection(groupsMap.get(key) ?? [])}
                  renderCard={renderCard}
                />
              ))}
            </div>
          ) : (
            <>
              {pageItems.map((acc) => renderCard(acc))}
              {pager}
            </>
          )}
        </div>

        {/* Side column */}
        <div className="min-w-0 space-y-6">
          <Panel>
            <div className="flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2.5 text-[20px] font-semibold tracking-[-0.02em]">
                <span className="h-2.5 w-2.5 rounded-full bg-[var(--brand)]" aria-hidden /> Signal activity log
              </h2>
              <span className="text-[12px] font-bold uppercase tracking-[0.1em] text-[var(--brand-active)]">Monitors</span>
            </div>
            {changeEvents.length ? (
              <ol className="mt-5">
                {changeEvents.slice(0, 5).map((ev, i, list) => (
                  <SignalLogItem key={ev.id} event={ev} last={i === list.length - 1} />
                ))}
              </ol>
            ) : (
              <div className="py-8 text-center">
                <Radio size={24} className="mx-auto text-[#B8C3CF]" aria-hidden />
                <p className="mt-2 text-[15px] font-semibold">No changes found yet</p>
                <p className="mt-1 text-[14px] leading-relaxed text-[var(--plum)]">
                  Monitors record leadership moves and other buying triggers here as they run.
                </p>
              </div>
            )}
            <Link
              href="/accounts/monitors"
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--lilac)] px-4 py-3 text-[15px] font-medium text-[var(--foreground)] transition hover:brightness-[0.98]"
            >
              Open monitors <ArrowRight size={16} aria-hidden />
            </Link>
          </Panel>

          <Panel>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[20px] font-semibold tracking-[-0.02em]">{coverage}% qualified</p>
              <TrendingUp size={20} className="text-[var(--brand-active)]" aria-hidden />
            </div>
            <p className="mt-3 text-[18px] font-semibold tracking-[-0.01em]">{workspaceName} coverage</p>
            <p className="mt-1 text-[14.5px] leading-relaxed text-[var(--plum)]">
              {qualified} of {accounts.length} accounts are researched or accepted by sales.
            </p>
            <div className="mt-5 flex items-center justify-between text-[14.5px] font-semibold">
              <span className="text-[var(--plum)]">Qualified accounts</span>
              <span>{coverage}%</span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-[var(--lilac)]">
              <div className="h-full rounded-full bg-[var(--brand)] transition-all duration-500" style={{ width: `${coverage}%` }} />
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
