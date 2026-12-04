"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronRight, Mail, Plus, Reply } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { listAccountEmails, type EmailMessage } from "../../lib/api/emails";
import { formatDate } from "../../lib/utils/dates";
import { ComposeEmailModal, type ComposeMode } from "./ComposeEmailModal";

type Thread = { key: string; messages: EmailMessage[]; last: EmailMessage; subject: string; who: string };

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Where the conversation stands, from the lead's side. */
function threadStatus(t: Thread): { label: string; tone: "green" | "amber" | "red" | "default" | "blue" } {
  const inbound = t.messages.filter((m) => m.direction === "in");
  if (inbound.some((m) => m.kind === "bounce")) return { label: "Bounced", tone: "red" };
  if (inbound.some((m) => m.kind === "reply")) return { label: "Replied", tone: "green" };
  if (inbound.some((m) => m.kind === "auto_reply")) return { label: "Out of office", tone: "amber" };
  return { label: "Sent · awaiting reply", tone: "default" };
}

function MessageRow({ m, open, onToggle }: { m: EmailMessage; open: boolean; onToggle: () => void }) {
  const inbound = m.direction === "in";
  const who = inbound ? (m.fromName ?? m.fromEmail) : m.sentFromInbox ? `${m.fromEmail} (from inbox)` : (m.sentByName ?? m.fromEmail);
  const kindNote = m.kind === "bounce" ? "Delivery failed" : m.kind === "auto_reply" ? "Automatic reply" : null;
  return (
    <li className={`rounded-[10px] border ${inbound ? "border-[var(--line)] bg-[var(--soft)]" : "border-[var(--line)] bg-white"}`}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-3 px-4 py-3 text-left">
        <span
          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
            inbound ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--brand)] text-[var(--on-brand)]"
          }`}
          aria-hidden
        >
          {inbound ? <ArrowDownLeft size={13} /> : <ArrowUpRight size={13} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 text-sm">
            <span className="font-semibold text-[var(--foreground)]">{who}</span>
            <span className="text-[var(--muted)]">→ {m.toEmail}</span>
            {kindNote ? <Badge tone={m.kind === "bounce" ? "red" : "amber"}>{kindNote}</Badge> : null}
          </span>
          {!open ? <span className="mt-0.5 block truncate text-sm text-[var(--muted)]">{m.snippet || "(no text)"}</span> : null}
        </span>
        <span className="shrink-0 text-xs text-[var(--muted)]">
          {formatDate(m.occurredAt)} {time(m.occurredAt)}
        </span>
      </button>
      {open ? (
        <div className="border-t border-[var(--line)] px-4 py-3">
          <p className="mb-2 text-xs font-semibold text-[var(--muted)]">{m.subject}</p>
          <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-[var(--foreground)]">{m.bodyText || m.snippet}</pre>
        </div>
      ) : null}
    </li>
  );
}

/**
 * Account → Emails: every conversation with this account's contacts, sent from connected mailboxes,
 * with the replies that came back (checked automatically). Everyone in the workspace sees the same history.
 */
export function EmailPanel({
  accountId,
  workspaceId,
  onCount,
}: {
  accountId: string;
  workspaceId: string;
  onCount?: (n: number) => void;
}) {
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [canSend, setCanSend] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openThreads, setOpenThreads] = useState<Set<string>>(new Set());
  const [openMessages, setOpenMessages] = useState<Set<string>>(new Set());
  const [compose, setCompose] = useState<ComposeMode | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await listAccountEmails(accountId, workspaceId);
      setMessages(r.messages);
      setCanSend(r.canSend);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load emails");
    } finally {
      setLoaded(true);
    }
  }, [accountId, workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const threads = useMemo(() => {
    const map = new Map<string, EmailMessage[]>();
    for (const m of messages) map.set(m.threadKey, [...(map.get(m.threadKey) ?? []), m]);
    const list: Thread[] = [...map.entries()].map(([key, msgs]) => {
      const first = msgs[0]!;
      const contactEmail = first.direction === "out" ? first.toEmail : first.fromEmail;
      return {
        key,
        messages: msgs,
        last: msgs[msgs.length - 1]!,
        subject: first.subject || "(no subject)",
        who: first.contactName ? `${first.contactName} · ${contactEmail}` : contactEmail,
      };
    });
    return list.sort((a, b) => b.last.occurredAt.localeCompare(a.last.occurredAt));
  }, [messages]);

  useEffect(() => {
    onCount?.(threads.length);
  }, [threads.length, onCount]);

  // The newest conversation starts open
  useEffect(() => {
    if (threads[0] && openThreads.size === 0) setOpenThreads(new Set([threads[0].key]));
  }, [threads, openThreads.size]);

  const toggle = (set: Set<string>, key: string, apply: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    apply(next);
  };

  return (
    <div className="rounded-[18px] border border-[var(--line)] bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px]">Emails</h2>
          <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
            Sent from your connected mailbox, so they show in its Sent folder. Replies are picked up automatically and land here
            for the whole team.
          </p>
        </div>
        {canSend ? (
          <Button variant="primary" onClick={() => setCompose({ kind: "new" })}>
            <Plus size={14} className="mr-1" aria-hidden />
            New email
          </Button>
        ) : null}
      </div>

      {!loaded ? <p className="mt-5 text-sm text-[var(--muted)]">Loading…</p> : null}
      {error ? <p className="mt-5 text-sm text-[var(--danger)]">{error}</p> : null}
      {loaded && !error && threads.length === 0 ? (
        <div className="mt-5 flex items-center gap-3 rounded-[12px] border border-dashed border-[var(--line)] px-4 py-6 text-sm text-[var(--muted)]">
          <Mail size={18} aria-hidden />
          No emails with this account yet.
        </div>
      ) : null}

      <ul className="mt-5 space-y-3">
        {threads.map((t) => {
          const open = openThreads.has(t.key);
          const status = threadStatus(t);
          const replyTo = [...t.messages].reverse().find((m) => m.direction === "in" && m.kind === "reply") ?? t.last;
          return (
            <li key={t.key} className="rounded-[12px] border border-[var(--line)]">
              <button
                type="button"
                onClick={() => toggle(openThreads, t.key, setOpenThreads)}
                aria-expanded={open}
                className="flex w-full items-center gap-3 px-4 py-3 text-left"
              >
                {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-[var(--foreground)]">{t.subject}</span>
                  <span className="block truncate text-xs text-[var(--muted)]">
                    {t.who} · {t.messages.length} {t.messages.length === 1 ? "email" : "emails"}
                  </span>
                </span>
                <Badge tone={status.tone}>{status.label}</Badge>
                <span className="hidden shrink-0 text-xs text-[var(--muted)] sm:block">{formatDate(t.last.occurredAt)}</span>
              </button>
              {open ? (
                <div className="space-y-3 border-t border-[var(--line)] px-4 py-4">
                  <ul className="space-y-2">
                    {t.messages.map((m) => (
                      <MessageRow key={m.id} m={m} open={openMessages.has(m.id)} onToggle={() => toggle(openMessages, m.id, setOpenMessages)} />
                    ))}
                  </ul>
                  {canSend && status.label !== "Bounced" ? (
                    <Button onClick={() => setCompose({ kind: "reply", to: replyTo })}>
                      <Reply size={14} className="mr-1.5" aria-hidden />
                      Reply
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {compose ? (
        <ComposeEmailModal
          open
          onClose={() => setCompose(null)}
          accountId={accountId}
          workspaceId={workspaceId}
          mode={compose}
          onSent={(m) => {
            setOpenThreads((s) => new Set([...s, m.threadKey]));
            void load();
          }}
        />
      ) : null}
    </div>
  );
}
