"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, FolderDown, Gauge, MessageSquareText, UserPlus, UserX, Users } from "lucide-react";
import { BellMenu, type BellItem } from "@/components/layout/AttentionBell";
import { useActiveInterval } from "@/hooks/useActiveInterval";
import {
  ACCESS_REQUESTS_CHANGED,
  DEMO_REQUESTS_CHANGED,
  getPlatformOverview,
  listAccessRequests,
  listDemoRequests,
  listPlatformWorkspaces,
} from "@/lib/api/platform";
import { listAllResourceSubmissions, RESOURCE_LEADS_CHANGED } from "@/lib/api/resources";
import { platformSupport, SUPPORT_CHANGED } from "@/lib/api/support";

/** Platform header bell: companies and workspaces that need the app owner's attention. */
export function PlatformBell() {
  const [items, setItems] = useState<BellItem[]>([]);

  const load = useCallback(async () => {
    const [ov, ws, ar, sup, dr, rl] = await Promise.allSettled([
      getPlatformOverview(),
      listPlatformWorkspaces(),
      listAccessRequests("pending"),
      platformSupport.inbox("open"),
      listDemoRequests("new"),
      listAllResourceSubmissions({ status: "new" }),
    ]);
    const next: BellItem[] = [];
    if (sup.status === "fulfilled") {
      const unread = sup.value.tickets.filter((t) => t.unread);
      next.push({
        key: "support",
        Icon: MessageSquareText,
        label: "Unread messages in your inbox",
        count: unread.length,
        href: "/platform/inbox",
        times: unread.map((t) => t.lastMessageAt),
        entries: unread.slice(0, 3).map((t) => ({ label: `${t.companyName}: ${t.subject}`, href: `/platform/inbox?id=${t.id}` })),
      });
    }
    if (dr.status === "fulfilled") {
      next.push({
        key: "demo-requests",
        Icon: CalendarCheck,
        label: "New demo requests",
        count: dr.value.counts.new,
        href: "/platform/demo-requests",
        times: dr.value.requests.map((r) => r.createdAt),
        entries: dr.value.requests.slice(0, 3).map((r) => ({
          label: `${r.name}${r.company ? ` (${r.company})` : ""}`,
          href: "/platform/demo-requests",
        })),
      });
    }
    if (rl.status === "fulfilled") {
      next.push({
        key: "resource-leads",
        Icon: FolderDown,
        label: "New guide & signal leads",
        count: rl.value.counts.new,
        href: "/platform/resources?tab=leads",
        times: rl.value.items.map((r) => r.createdAt),
        entries: rl.value.items.slice(0, 3).map((r) => ({
          label: `${r.name} — ${r.resourceTitle}`,
          href: "/platform/resources?tab=leads",
        })),
      });
    }
    if (ar.status === "fulfilled") {
      next.push({
        key: "access-requests",
        Icon: UserPlus,
        label: "Access requests waiting for approval",
        count: ar.value.counts.pending,
        href: "/platform/access-requests",
      });
    }
    if (ov.status === "fulfilled") {
      const companies = ov.value.companies;
      next.push({
        key: "quota",
        Icon: Gauge,
        label: "Companies at 90%+ of research units",
        count: companies.filter((c) => c.researchQuotaMonthly && c.researchUsedMonthly / c.researchQuotaMonthly >= 0.9).length,
        href: "/platform",
      });
      next.push({
        key: "no-members",
        Icon: UserX,
        label: "Companies with no active members",
        count: companies.filter((c) => c.members === 0).length,
        href: "/platform/companies",
      });
    }
    if (ws.status === "fulfilled") {
      next.push({
        key: "empty-workspaces",
        Icon: Users,
        label: "Workspaces with no members",
        count: ws.value.workspaces.filter((w) => w.members === 0).length,
        href: "/platform/workspaces",
      });
    }
    setItems(next);
  }, []);

  // Load once, then refresh every minute while the user is active, and when the panel opens
  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener(ACCESS_REQUESTS_CHANGED, onChange);
    window.addEventListener(DEMO_REQUESTS_CHANGED, onChange);
    window.addEventListener(RESOURCE_LEADS_CHANGED, onChange);
    window.addEventListener(SUPPORT_CHANGED, onChange);
    return () => {
      window.removeEventListener(ACCESS_REQUESTS_CHANGED, onChange);
      window.removeEventListener(DEMO_REQUESTS_CHANGED, onChange);
      window.removeEventListener(RESOURCE_LEADS_CHANGED, onChange);
      window.removeEventListener(SUPPORT_CHANGED, onChange);
    };
  }, [load]);
  useActiveInterval(() => void load(), 60_000);

  return <BellMenu storageKey="platform" items={items} onOpen={() => void load()} />;
}
