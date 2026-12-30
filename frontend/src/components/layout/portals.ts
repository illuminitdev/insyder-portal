import {
  BookOpenCheck,
  Building2,
  ChartNoAxesCombined,
  ChartSpline,
  ClipboardCheck,
  Compass,
  Inbox,
  LayoutDashboard,
  SendHorizontal,
  Settings,
  Shapes,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Capability } from "../../lib/auth/capabilities";
import { SHOW_PLANS } from "../../lib/features";

type Can = (cap: Capability) => boolean;

export type PortalKey = "admin" | "researcher" | "reviewer" | "sdr" | "analyst" | "partner";

export type PortalItem = { href: string; label: string; visible?: (can: Can) => boolean };

/** One left-menu entry. Hrefs are portal-relative ("/accounts/pipeline"); the portal prefix is added when shown. */
export type PortalSection = {
  key: string;
  label: string;
  Icon: LucideIcon;
  items: PortalItem[];
  /** Pages outside the sub-menu that still belong here, e.g. /accounts/detail under Accounts */
  owns?: string[];
};

export type Portal = {
  key: PortalKey;
  label: string;
  /** URL prefix: every page of this portal lives under it */
  prefix: string;
  sections: PortalSection[];
};

const settings = (extra: PortalItem[] = []): PortalSection => ({
  key: "settings",
  label: "Settings",
  Icon: Settings,
  items: [
    ...extra,
    { href: "/settings/profile", label: "Profile" },
    { href: "/settings/how-it-works", label: "How it works" },
    { href: "/settings/contact", label: "Contact" },
  ],
});

/** Account pages opened from lists (not in the menu) */
const ACCOUNT_PAGES = ["/accounts/detail", "/accounts/qualification", "/accounts/stakeholder"];

const overview: PortalSection = {
  key: "overview",
  label: "Overview",
  Icon: LayoutDashboard,
  items: [{ href: "/overview", label: "Overview" }],
};

const reports: PortalSection = {
  key: "reports",
  label: "Reports",
  Icon: ChartSpline,
  items: [{ href: "/reports/outcomes", label: "Outcomes", visible: (can) => can("view_outcomes") }],
};

const monitors: PortalSection = {
  key: "monitors",
  label: "Monitors",
  Icon: ChartNoAxesCombined,
  items: [{ href: "/accounts/monitors", label: "Monitors" }],
};

/**
 * Each role has its own portal: its own address, menu and pages. Portals never share a
 * screen; work moves between them only by hand-off (a task, a brief sent for review, a
 * shared handoff), and each portal shows what arrived from the others.
 */
export const PORTALS: Record<PortalKey, Portal> = {
  admin: {
    key: "admin",
    label: "Tenant admin",
    prefix: "/admin",
    sections: [
      overview,
      {
        key: "discover",
        label: "Discover",
        Icon: Compass,
        items: [
          { href: "/discover/markets", label: "Market map" },
          { href: "/discover/assign", label: "Find & assign" },
          { href: "/discover/playbooks", label: "Playbooks" },
        ],
      },
      {
        key: "accounts",
        label: "Accounts",
        Icon: Building2,
        owns: ACCOUNT_PAGES,
        items: [
          { href: "/accounts/watchlist", label: "Watchlist & imports" },
          { href: "/accounts/opportunities", label: "Opportunities" },
          { href: "/accounts/competitors", label: "Competitors" },
          { href: "/accounts/pipeline", label: "Pipeline" },
          { href: "/accounts/qualify", label: "Qualify a lead" },
          { href: "/accounts/sales-acceptance", label: "Sales acceptance" },
          { href: "/accounts/review", label: "Review a brief" },
          { href: "/accounts/crm", label: "Send to CRM" },
        ],
      },
      monitors,
      {
        key: "outreach",
        label: "Outreach",
        Icon: SendHorizontal,
        items: [
          { href: "/outreach/tasks", label: "Tasks" },
          { href: "/outreach/drafts", label: "Drafts" },
          { href: "/outreach/work", label: "Work my tasks" },
        ],
      },
      reports,
      { key: "members", label: "Members", Icon: Users, items: [{ href: "/members", label: "Members" }] },
      { key: "inbox", label: "Inbox", Icon: Inbox, items: [{ href: "/inbox", label: "Inbox" }] },
      {
        key: "workspaces",
        label: "Workspaces",
        Icon: Shapes,
        items: [{ href: "/workspaces", label: "Workspaces" }],
      },
      settings([
        { href: "/settings/offer", label: "Offer & targeting" },
        { href: "/settings/suppressions", label: "Suppressions" },
        { href: "/settings/usage", label: "Usage" },
        // Hidden for demos (see lib/features.ts)
        ...(SHOW_PLANS ? [{ href: "/settings/billing", label: "Plan & billing" }] : []),
        { href: "/settings/crm", label: "Connect to CRM" },
        { href: "/settings/email", label: "Email" },
        { href: "/settings/branding", label: "Branding" },
      ]),
    ],
  },

  researcher: {
    key: "researcher",
    label: "Researcher",
    prefix: "/researcher",
    sections: [
      overview,
      {
        key: "leads",
        label: "My leads",
        Icon: Inbox,
        items: [
          { href: "/accounts/qualify", label: "Qualify a lead" },
          { href: "/outreach/work", label: "Work my tasks" },
          { href: "/outreach/tasks", label: "Tasks" },
        ],
      },
      {
        key: "discover",
        label: "Discover",
        Icon: Compass,
        items: [
          { href: "/discover/markets", label: "Market map" },
          { href: "/discover/assign", label: "Find & assign" },
          { href: "/discover/playbooks", label: "Playbooks" },
        ],
      },
      {
        key: "accounts",
        label: "Accounts",
        Icon: Building2,
        owns: ACCOUNT_PAGES,
        items: [
          { href: "/accounts/watchlist", label: "Watchlist & imports" },
          { href: "/accounts/opportunities", label: "Opportunities" },
          { href: "/accounts/competitors", label: "Competitors" },
          { href: "/accounts/pipeline", label: "Pipeline" },
        ],
      },
      monitors,
      { key: "outreach", label: "Outreach", Icon: SendHorizontal, items: [{ href: "/outreach/drafts", label: "Drafts" }] },
      reports,
      settings([{ href: "/settings/usage", label: "Usage" }]),
    ],
  },

  reviewer: {
    key: "reviewer",
    label: "Sales reviewer",
    prefix: "/reviewer",
    sections: [
      overview,
      {
        key: "review",
        label: "Review",
        Icon: ClipboardCheck,
        items: [
          { href: "/accounts/review", label: "Review a brief" },
          { href: "/accounts/sales-acceptance", label: "Sales acceptance" },
        ],
      },
      {
        key: "discover",
        label: "Discover",
        Icon: Compass,
        items: [{ href: "/discover/markets", label: "Market map" }],
      },
      {
        key: "accounts",
        label: "Accounts",
        Icon: Building2,
        owns: ACCOUNT_PAGES,
        items: [
          { href: "/accounts/opportunities", label: "Opportunities" },
          { href: "/accounts/competitors", label: "Competitors" },
          { href: "/accounts/pipeline", label: "Pipeline" },
          { href: "/accounts/watchlist", label: "Watchlist" },
        ],
      },
      monitors,
      {
        key: "outreach",
        label: "Outreach",
        Icon: SendHorizontal,
        items: [
          { href: "/outreach/tasks", label: "Tasks" },
          { href: "/outreach/work", label: "Work my tasks" },
          { href: "/outreach/drafts", label: "Drafts" },
        ],
      },
      reports,
      settings(),
    ],
  },

  sdr: {
    key: "sdr",
    label: "SDR",
    prefix: "/sdr",
    sections: [
      overview,
      {
        key: "work",
        label: "My work",
        Icon: BookOpenCheck,
        items: [
          { href: "/outreach/work", label: "Work my tasks" },
          { href: "/outreach/tasks", label: "Tasks" },
        ],
      },
      {
        key: "accounts",
        label: "Accounts",
        Icon: Building2,
        owns: ACCOUNT_PAGES,
        items: [
          { href: "/accounts/opportunities", label: "Opportunities" },
          { href: "/accounts/competitors", label: "Competitors" },
          { href: "/accounts/pipeline", label: "Pipeline" },
          { href: "/accounts/watchlist", label: "My accounts" },
        ],
      },
      { key: "outreach", label: "Outreach", Icon: SendHorizontal, items: [{ href: "/outreach/drafts", label: "Drafts" }] },
      reports,
      settings(),
    ],
  },

  analyst: {
    key: "analyst",
    label: "Analyst",
    prefix: "/analyst",
    sections: [overview, reports, settings()],
  },

  partner: {
    key: "partner",
    label: "Partner",
    prefix: "/partner",
    sections: [
      overview,
      {
        key: "shared",
        label: "Shared with me",
        Icon: Inbox,
        items: [{ href: "/shared", label: "Shared handoffs" }],
      },
      settings(),
    ],
  },
};

const ROLE_PORTAL: Record<string, PortalKey> = {
  tenant_admin: "admin",
  researcher: "researcher",
  sales_reviewer: "reviewer",
  sdr: "sdr",
  analyst: "analyst",
  partner: "partner",
};

export function portalForRole(role: string | null | undefined): Portal | null {
  const key = role ? ROLE_PORTAL[role] : undefined;
  return key ? PORTALS[key] : null;
}

/** "/researcher/accounts/qualify" → "/accounts/qualify" (any portal's prefix is removed). */
export function toPortalPath(pathname: string): string {
  for (const p of Object.values(PORTALS)) {
    if (pathname === p.prefix) return "/";
    if (pathname.startsWith(`${p.prefix}/`)) return pathname.slice(p.prefix.length);
  }
  return pathname;
}

const matches = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/** Sections and sub-pages this member may use in their portal, in menu order. */
export function visibleSections(portal: Portal, can: Can): PortalSection[] {
  return portal.sections
    .map((s) => ({ ...s, items: s.items.filter((i) => !i.visible || i.visible(can)) }))
    .filter((s) => s.items.length > 0);
}

/** The menu section a portal-relative path belongs to (its own sub-pages first, then pages it owns). */
export function sectionOf(sections: PortalSection[], path: string): PortalSection | undefined {
  return (
    sections.find((s) => s.items.some((i) => matches(path, i.href))) ??
    sections.find((s) => s.owns?.some((o) => matches(path, o)))
  );
}

export function portalHome(portal: Portal, can: Can): string {
  const first = visibleSections(portal, can)[0]?.items[0]?.href ?? "/settings/how-it-works";
  return portal.prefix + first;
}

/** First path segments of pages that live inside a portal ("/accounts/…", "/outreach/…"). */
const PORTAL_PAGES = /^\/(overview|discover|accounts|outreach|reports|members|inbox|workspaces|settings|shared)(\/|\?|$)/;

export function isPortalPage(path: string) {
  return PORTAL_PAGES.test(path);
}

/** Adds the member's portal prefix to a portal page path; leaves anything else alone. */
export function inPortal(prefix: string, path: string) {
  return isPortalPage(path) ? prefix + path : path;
}
