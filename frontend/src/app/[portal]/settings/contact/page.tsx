"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, SendHorizontal } from "lucide-react";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingState } from "@/components/common/LoadingState";
import { PageHeader } from "@/components/layout/PageHeader";
import { Conversation } from "@/components/support/Conversation";
import { TicketList } from "@/components/support/TicketList";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Field, FormError, FormNotice, inputClass } from "@/components/ui/Field";
import { useActiveInterval } from "@/hooks/useActiveInterval";
import { useWorkspace } from "@/hooks/useWorkspace";
import { createTicket, listMyTickets, workspaceSupport, type SupportTarget, type SupportTicket } from "@/lib/api/support";

const WHO: Record<SupportTarget, string> = { tenant: "your tenant admin", platform: "the Insyder team" };

function Contact({ workspaceId }: { workspaceId: string }) {
  const api = useMemo(() => workspaceSupport(workspaceId), [workspaceId]);
  // ?id= comes from the bell
  const linkedId = useSearchParams().get("id");
  const [selected, setSelected] = useState<string | null>(linkedId);
  const [goesTo, setGoesTo] = useState<SupportTarget | null>(null);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (linkedId) setSelected(linkedId);
  }, [linkedId]);

  const load = useCallback(async () => {
    try {
      const r = await listMyTickets(workspaceId);
      setGoesTo(r.goesTo);
      setTickets(r.tickets);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load your messages");
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);
  useActiveInterval(() => void load(), 60_000);

  if (!goesTo) return loadError ? <ErrorState message={loadError} /> : <LoadingState />;

  if (selected) {
    return (
      <div className="max-w-3xl space-y-4">
        <Button variant="ghost" onClick={() => setSelected(null)}>
          <ArrowLeft size={15} className="mr-1.5" aria-hidden />
          Back to Contact
        </Button>
        <Card className="!p-0">
          <Conversation key={selected} api={api} id={selected} onChanged={load} />
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Contact"
        description={`Having a problem or a question? Write it here and it goes to ${WHO[goesTo]}. You'll see the reply on this page and in the bell.`}
      />
      <div className="space-y-6">
        {loadError ? <ErrorState message={loadError} /> : null}
        <Card>
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              setNotice(null);
              try {
                const r = await createTicket(workspaceId, { subject: subject.trim(), message: message.trim() });
                setSubject("");
                setMessage("");
                setNotice(`Sent to ${WHO[r.target]}.`);
                await load();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Could not send your message");
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field label="Subject">
              <input
                className={inputClass}
                required
                maxLength={150}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. My import stopped halfway"
              />
            </Field>
            <Field label="Message" hint="Say what you were doing and what happened. Don't include passwords.">
              <textarea
                className={inputClass}
                required
                rows={5}
                maxLength={4000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </Field>
            <FormError message={error} />
            <FormNotice message={notice} />
            <div className="flex justify-end">
              <Button type="submit" variant="primary" disabled={busy || !subject.trim() || !message.trim()}>
                <SendHorizontal size={15} className="mr-1.5" aria-hidden />
                {busy ? "Sending…" : "Send"}
              </Button>
            </div>
          </form>
        </Card>

        <Card className="!p-0 overflow-hidden">
          <h2 className="border-b border-[var(--line)] px-5 py-4 text-[16px]">Your messages</h2>
          {tickets.length ? (
            <TicketList
              tickets={tickets}
              selectedId={null}
              onSelect={(id) => {
                setNotice(null);
                setSelected(id);
              }}
              describe={(t) => `To ${WHO[t.target]}`}
              showStatus
            />
          ) : (
            <p className="px-5 py-8 text-center text-sm text-[var(--muted)]">You haven&apos;t sent any messages yet.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

/** Every role: write to the person who can help (tenant admin, or the Insyder team for tenant admins). */
export default function ContactPage() {
  const { workspaceId } = useWorkspace();
  return workspaceId ? <Contact key={workspaceId} workspaceId={workspaceId} /> : null;
}
