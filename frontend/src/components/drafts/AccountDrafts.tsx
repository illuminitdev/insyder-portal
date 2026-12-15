"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { PortalLink as Link } from "@/components/layout/PortalLink";
import { createDraft, type Draft } from "../../lib/api/drafts";
import { getMailboxes } from "../../lib/api/mailboxes";
import { useWorkspace } from "../../hooks/useWorkspace";
import { formatDate } from "../../lib/utils/dates";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { FormError } from "../ui/Field";
import { DraftEditor } from "./DraftEditor";

type Channel = "email" | "linkedin_note";

const isLinkedIn = (d: Draft) => d.channel.startsWith("linkedin");

/**
 * Account → Emails: this account's email and LinkedIn drafts. They don't need a connected mailbox:
 * without one, an approved draft can still be copied or exported.
 */
export function AccountDrafts({
  accountId,
  workspaceId,
  drafts,
  lockedReason,
  onChanged,
}: {
  accountId: string;
  workspaceId: string;
  drafts: Draft[];
  /** Why drafts can't be created yet (e.g. no reviewed evidence) */
  lockedReason?: string;
  onChanged: () => Promise<void>;
}) {
  const { can } = useWorkspace();
  const canDraft = can("drafts");
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState<Channel | null>(null);
  const [error, setError] = useState<string | null>(null);
  // null = not known (loading, or the check failed): say nothing
  const [mailbox, setMailbox] = useState<{ connected: boolean; canManage: boolean } | null>(null);

  useEffect(() => {
    if (!canDraft) return;
    let live = true;
    getMailboxes(workspaceId)
      .then((r) => live && setMailbox({ connected: r.mailboxes.some((m) => m.status === "active"), canManage: r.canManage }))
      .catch(() => live && setMailbox(null));
    return () => {
      live = false;
    };
  }, [workspaceId, canDraft]);

  async function create(channel: Channel) {
    setCreating(channel);
    setError(null);
    try {
      const { draft } = await createDraft(accountId, workspaceId, channel);
      await onChanged();
      setOpenIds((s) => new Set([...s, draft.id]));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create draft");
    } finally {
      setCreating(null);
    }
  }

  function toggle(id: string) {
    setOpenIds((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  const groups: Array<{ channel: Channel; title: string; create: string; empty: string; items: Draft[] }> = [
    {
      channel: "email",
      title: "Email drafts",
      create: "Email draft",
      empty: "No email drafts for this account yet.",
      items: drafts.filter((d) => !isLinkedIn(d)),
    },
    {
      channel: "linkedin_note",
      title: "LinkedIn drafts",
      create: "LinkedIn draft",
      empty: "No LinkedIn drafts for this account yet.",
      items: drafts.filter(isLinkedIn),
    },
  ];

  return (
    <div className="rounded-[18px] border border-[var(--line)] bg-white p-5 sm:p-6">
      <h2 className="text-[16px]">Drafts</h2>
      <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
        Written from your offer and reviewed evidence. Check and approve a draft before using it.
      </p>
      {mailbox && !mailbox.connected ? (
        <p className="mt-4 rounded-[10px] bg-[var(--badge-amber-bg)] px-4 py-3 text-sm text-[var(--badge-amber-fg)]">
          No active mailbox is connected, so emails can&apos;t be sent from Insyder. You can still write and approve drafts, then
          copy them.{" "}
          {mailbox.canManage ? (
            <Link href="/settings/email" className="font-semibold underline">
              Connect a mailbox
            </Link>
          ) : (
            "A tenant admin can connect one in Settings → Email."
          )}
        </p>
      ) : null}
      {canDraft && lockedReason ? <p className="mt-4 text-sm text-[var(--muted)]">To create drafts: {lockedReason}.</p> : null}
      <FormError message={error} />

      {groups.map((g) => (
        <section key={g.channel} className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {g.title} ({g.items.length})
            </h3>
            {canDraft ? (
              <Button disabled={Boolean(lockedReason) || creating !== null} title={lockedReason} onClick={() => void create(g.channel)}>
                <Plus size={14} className="mr-1" aria-hidden />
                {creating === g.channel ? "Creating…" : g.create}
              </Button>
            ) : null}
          </div>
          {g.items.length === 0 ? (
            <p className="mt-3 rounded-[12px] border border-dashed border-[var(--line)] px-4 py-4 text-sm text-[var(--muted)]">{g.empty}</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {g.items.map((d) => {
                const open = openIds.has(d.id);
                return (
                  <li key={d.id} className="rounded-[12px] border border-[var(--line)]">
                    <button
                      type="button"
                      onClick={() => toggle(d.id)}
                      aria-expanded={open}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left"
                    >
                      {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                      <span className="min-w-0 flex-1 truncate font-semibold text-[var(--foreground)]">
                        {(isLinkedIn(d) ? null : d.subject) || d.body || "(empty draft)"}
                      </span>
                      <Badge tone={d.approvedAt ? "green" : "amber"}>{d.approvedAt ? "Approved" : "Needs review"}</Badge>
                      <span className="hidden shrink-0 text-xs text-[var(--muted)] sm:block">{formatDate(d.updatedAt)}</span>
                    </button>
                    {open ? (
                      <div className="border-t border-[var(--line)] p-4">
                        <DraftEditor draft={d} workspaceId={workspaceId} onSaved={() => void onChanged()} />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
