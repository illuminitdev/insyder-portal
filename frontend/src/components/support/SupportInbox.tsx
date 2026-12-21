"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Inbox, MessageSquareText } from "lucide-react";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingState } from "@/components/common/LoadingState";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { useActiveInterval } from "@/hooks/useActiveInterval";
import type { SupportApi, SupportInbox as InboxData, SupportStatus, SupportTicket } from "@/lib/api/support";
import { Conversation } from "./Conversation";
import { TicketList } from "./TicketList";

const TABS: Array<{ key: SupportStatus; label: string }> = [
  { key: "open", label: "Open" },
  { key: "resolved", label: "Resolved" },
];

/** Received "Contact" messages: list on the left, conversation on the right. Used by tenant and platform admins. */
export function SupportInbox({
  api,
  description,
  empty,
  onForward,
  showCompany = false,
}: {
  api: SupportApi;
  description: string;
  empty: string;
  onForward?: (id: string) => Promise<unknown>;
  showCompany?: boolean;
}) {
  // ?id= comes from the bell
  const linkedId = useSearchParams().get("id");
  const [tab, setTab] = useState<SupportStatus>("open");
  const [selected, setSelected] = useState<string | null>(linkedId);
  const [data, setData] = useState<InboxData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (linkedId) setSelected(linkedId);
  }, [linkedId]);

  const load = useCallback(async () => {
    try {
      setData(await api.inbox(tab));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the inbox");
    }
  }, [api, tab]);

  useEffect(() => {
    void load();
  }, [load]);
  useActiveInterval(() => void load(), 60_000);

  if (!data) return error ? <ErrorState message={error} /> : <LoadingState />;

  const describe = (t: SupportTicket) =>
    [t.requesterName, showCompany ? t.companyName : null, onForward && t.forwardedAt ? "Forwarded to Insyder" : null]
      .filter(Boolean)
      .join(" · ");

  return (
    <div>
      <PageHeader title="Inbox" description={description} />
      {error ? <ErrorState message={error} /> : null}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
        <Card className="!p-0 overflow-hidden">
          <div className="flex gap-1 border-b border-[var(--line)] px-2" role="tablist" aria-label="Message status">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => {
                  setTab(t.key);
                  setSelected(null);
                }}
                className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium ${
                  tab === t.key
                    ? "border-[var(--brand-active)] text-[var(--foreground)]"
                    : "border-transparent text-[var(--muted)] hover:text-[var(--foreground)]"
                }`}
              >
                {t.label}
                <span className="rounded-full bg-[var(--chip-bg)] px-2 py-0.5 text-xs tabular-nums">{data.counts[t.key]}</span>
              </button>
            ))}
          </div>
          {data.tickets.length ? (
            <TicketList tickets={data.tickets} selectedId={selected} onSelect={setSelected} describe={describe} />
          ) : (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
              <Inbox size={26} className="text-[var(--muted)]" aria-hidden />
              <p className="text-sm text-[var(--muted)]">{tab === "open" ? empty : "Nothing resolved yet."}</p>
            </div>
          )}
        </Card>

        <Card className="!p-0">
          {selected ? (
            <Conversation
              key={selected}
              api={api}
              id={selected}
              onChanged={load}
              onForward={onForward}
              showCompany={showCompany}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <MessageSquareText size={26} className="text-[var(--muted)]" aria-hidden />
              <p className="text-sm text-[var(--muted)]">Choose a message to read and answer it.</p>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
