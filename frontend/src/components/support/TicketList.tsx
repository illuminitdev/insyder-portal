"use client";

import { Badge } from "@/components/ui/Badge";
import { KeyRound } from "lucide-react";
import type { SupportTicket } from "@/lib/api/support";

export function formatWhen(value: string) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(undefined, today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" });
}

/** Conversations, newest activity first. `describe` is the second line (who sent it, or who has it). */
export function TicketList({
  tickets,
  selectedId,
  onSelect,
  describe,
  showStatus = false,
}: {
  tickets: SupportTicket[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  describe: (t: SupportTicket) => string;
  showStatus?: boolean;
}) {
  return (
    <ul className="divide-y divide-[var(--line)]">
      {tickets.map((t) => {
        const active = t.id === selectedId;
        return (
          <li key={t.id}>
            <button
              type="button"
              aria-current={active ? "true" : undefined}
              onClick={() => onSelect(t.id)}
              className={`flex w-full items-start gap-3 px-5 py-3.5 text-left transition-colors ${
                active ? "bg-[var(--brand-tint)]" : "hover:bg-[var(--chip-bg)]"
              }`}
            >
              <span
                className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${t.unread ? "bg-[var(--brand-active)]" : "bg-transparent"}`}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  {t.kind === "password_reset" ? <KeyRound size={14} className="shrink-0 text-[var(--muted)]" aria-hidden /> : null}
                  <span
                    className={`truncate text-[14px] text-[var(--foreground)] ${t.unread ? "font-semibold" : "font-medium"}`}
                  >
                    {t.subject}
                  </span>
                  {t.unread ? <span className="sr-only">(unread)</span> : null}
                </span>
                <span className="mt-0.5 block truncate text-[12.5px] text-[var(--muted)]">{describe(t)}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-[12px] text-[var(--muted)]">{formatWhen(t.lastMessageAt)}</span>
                {showStatus ? (
                  <Badge tone={t.status === "open" ? "amber" : "green"}>{t.status === "open" ? "Open" : "Resolved"}</Badge>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
