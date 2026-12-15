"use client";

import { listAccounts, listPeople } from "@/lib/api/accounts";
import { getCrmConnection } from "@/lib/api/crm";
import { listDrafts } from "@/lib/api/drafts";
import { getOffer, getOutcomes } from "@/lib/api/settings";
import { listTasks } from "@/lib/api/tasks";
import { useSource } from "../overview/DashboardKit";

export type SetupStepKey = "offer" | "team" | "crm" | "discover" | "qualify" | "accept" | "outreach" | "handoff";

export type SetupProgress = {
  /** Our website is saved, even if its suggestions haven't been applied yet */
  websiteAdded: boolean;
  done: ReadonlySet<SetupStepKey>;
};

/** Handoffs are counted from here on: effectively all time (the report defaults to a recent window) */
const ALL_TIME = "2020-01-01T00:00:00.000Z";

async function loadProgress(ws: string): Promise<SetupProgress> {
  // Only the offer is essential. If another check fails, its step simply isn't marked as completed.
  const check = (p: Promise<boolean>) => p.catch(() => false);
  const accounts = listAccounts(ws).then((r) => r.accounts);
  const [{ offer }, team, crm, discover, qualify, accept, taskDone, draftApproved, handoff] = await Promise.all([
    getOffer(ws),
    check(listPeople(ws).then((r) => r.people.length > 1)),
    check(getCrmConnection(ws).then((r) => r.connection?.status === "connected")),
    check(accounts.then((xs) => xs.length > 0)),
    check(accounts.then((xs) => xs.some((a) => a.acceptanceState !== "draft"))),
    check(accounts.then((xs) => xs.some((a) => a.acceptanceState === "accepted"))),
    check(listTasks(ws).then((r) => r.tasks.some((t) => t.status === "completed"))),
    check(listDrafts(ws).then((r) => r.drafts.some((d) => d.approvedAt))),
    check(getOutcomes(ws, ALL_TIME).then((r) => (r.metrics?.partnerHandoffsShared ?? 0) > 0)),
  ]);
  const websiteAdded = Boolean(offer?.sellerWebsite?.trim());
  const steps: Record<SetupStepKey, boolean> = {
    // Older workspaces were created with a sample offer, so the text alone doesn't prove anyone set it:
    // it must have been saved in Settings (structuredQuery) or come with our website
    offer: Boolean(offer?.offering.trim() && (offer.structuredQuery || websiteAdded)),
    team,
    crm,
    discover,
    qualify,
    accept,
    outreach: taskDone || draftApproved,
    handoff,
  };
  return { websiteAdded, done: new Set((Object.keys(steps) as SetupStepKey[]).filter((k) => steps[k])) };
}

/** What a tenant admin has already set up. undefined = loading, null = not a tenant admin or unavailable. */
export function useSetupProgress(workspaceId: string | null, role: string | null) {
  const enabled = Boolean(workspaceId) && role === "tenant_admin";
  return useSource(enabled ? () => loadProgress(workspaceId!) : null, [workspaceId, enabled]);
}
