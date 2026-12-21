"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, CornerUpRight, KeyRound, RotateCcw, SendHorizontal, TriangleAlert } from "lucide-react";
import { LoadingState } from "@/components/common/LoadingState";
import { ErrorState } from "@/components/common/ErrorState";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { FormError, inputClass } from "@/components/ui/Field";
import { ROLE_LABELS } from "@/lib/auth/capabilities";
import { supportChanged, type SupportApi, type SupportMessage, type SupportTicket } from "@/lib/api/support";

function formatDateTime(value: string) {
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** One conversation: messages, reply box and what this viewer can do with it. Remount per ticket (key={id}). */
export function Conversation({
  api,
  id,
  onChanged,
  onForward,
  showCompany = false,
}: {
  api: SupportApi;
  id: string;
  /** The list should reload: it was read, answered, resolved… */
  onChanged: () => void;
  /** Tenant admin only: pass a member's message on to the Insyder team */
  onForward?: (id: string) => Promise<unknown>;
  showCompany?: boolean;
}) {
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"forward" | "reset" | null>(null);
  // Shown once, on this screen only; it is not saved in the conversation
  const [issued, setIssued] = useState<{ email: string; tempPassword: string } | null>(null);

  const load = useCallback(async () => {
    const r = await api.open(id);
    setTicket(r.ticket);
    setMessages(r.messages);
    onChanged();
    supportChanged();
  }, [api, id, onChanged]);

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : "Could not open this message"));
  }, [load]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setConfirm(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  if (!ticket) return error ? <ErrorState message={error} /> : <LoadingState label="Opening message…" />;

  const open = ticket.status === "open";
  // A forwarded password request is handled by the Insyder team, not by the admin who forwarded it
  const withOthers = Boolean(onForward) && ticket.target === "platform";
  const canReset = !ticket.mine && ticket.kind === "password_reset" && open && !withOthers;
  const canForward = Boolean(onForward) && !ticket.mine && ticket.target === "tenant" && open;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px]">{ticket.subject}</h2>
            <Badge tone={open ? "amber" : "green"}>{open ? "Open" : "Resolved"}</Badge>
          </div>
          <p className="mt-1 text-[13px] text-[var(--muted)]">
            {ticket.mine
              ? ticket.target === "platform"
                ? ticket.forwardedAt
                  ? "Your admin passed this on to the Insyder team"
                  : "Sent to the Insyder team"
                : "Sent to your tenant admin"
              : [
                  ticket.requesterName,
                  ticket.requesterEmail,
                  ROLE_LABELS[ticket.requesterRole ?? ""],
                  showCompany ? `${ticket.companyName} (${ticket.workspaceName})` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </p>
          {!ticket.mine && ticket.forwardedAt ? (
            <p className="mt-1 text-[13px] text-[var(--muted)]">
              {withOthers ? "Forwarded to the Insyder team" : "Forwarded"} by {ticket.forwardedByName ?? "a tenant admin"}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {canForward ? (
            <Button disabled={busy} onClick={() => setConfirm("forward")}>
              <CornerUpRight size={15} className="mr-1.5" aria-hidden />
              Forward to Insyder
            </Button>
          ) : null}
          <Button disabled={busy} onClick={() => void run(() => api.setStatus(id, open ? "resolved" : "open"))}>
            {open ? <Check size={15} className="mr-1.5" aria-hidden /> : <RotateCcw size={15} className="mr-1.5" aria-hidden />}
            {open ? "Mark resolved" : "Reopen"}
          </Button>
        </div>
      </div>

      <div className="space-y-4 px-5 py-5">
        {confirm === "forward" ? (
          <div className="rounded-[12px] border border-[var(--line)] bg-[var(--chip-bg)] p-4 text-sm">
            <p>
              The Insyder team will see this whole conversation and answer {ticket.requesterName} directly. You can still
              follow it here.
            </p>
            <div className="mt-3 flex gap-2">
              <Button variant="primary" disabled={busy} onClick={() => void run(() => onForward!(id))}>
                Forward
              </Button>
              <Button disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        {canReset ? (
          <div className="rounded-[12px] border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="flex items-start gap-2">
              <TriangleAlert size={17} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                This came from the login page, where anyone can type any email. Check with {ticket.requesterName} in a way
                you already trust (not just the contact details in this message) before you reset anything.
              </span>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {confirm === "reset" ? (
                <>
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => void run(async () => setIssued(await api.resetPassword(id)))}
                  >
                    Yes, I checked. Reset it
                  </Button>
                  <Button disabled={busy} onClick={() => setConfirm(null)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button disabled={busy} onClick={() => setConfirm("reset")}>
                  <KeyRound size={15} className="mr-1.5" aria-hidden />
                  Create temporary password
                </Button>
              )}
            </div>
          </div>
        ) : null}

        {issued ? (
          <div role="status" className="rounded-[12px] bg-[var(--badge-green-bg)] p-4 text-sm text-[var(--badge-green-fg)]">
            <p>
              Temporary password for <strong>{issued.email}</strong>:
            </p>
            <p className="mt-1.5 select-all font-mono text-[17px] font-semibold tracking-wide">{issued.tempPassword}</p>
            <p className="mt-1.5">
              Copy it now, it won&apos;t be shown again. Pass it on by phone or chat; they choose their own password when they
              log in.
            </p>
          </div>
        ) : null}

        <ul className="space-y-3">
          {messages.map((m) => (
            <li key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] rounded-[14px] px-4 py-2.5 ${
                  m.mine ? "bg-[var(--brand-tint)]" : "border border-[var(--line)] bg-white"
                }`}
              >
                <p className="text-[12px] text-[var(--muted)]">
                  <span className="font-semibold text-[var(--foreground)]">{m.mine ? "You" : m.authorName}</span>
                  {m.side === "tenant_admin" ? " · Tenant admin" : ""} · {formatDateTime(m.createdAt)}
                </p>
                <p className="mt-1 whitespace-pre-line break-words text-sm text-[var(--foreground)]">{m.body}</p>
              </div>
            </li>
          ))}
        </ul>

        <form
          className="space-y-3 border-t border-[var(--line)] pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.reply(id, text.trim());
              setText("");
            });
          }}
        >
          <label className="block">
            <span className="sr-only">Reply</span>
            <textarea
              className={inputClass}
              rows={3}
              maxLength={4000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={ticket.mine && !open ? "Not solved? Write here to reopen it" : "Write a reply"}
            />
          </label>
          <FormError message={error} />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
              <SendHorizontal size={15} className="mr-1.5" aria-hidden />
              Send reply
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
