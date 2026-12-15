"use client";

import { useEffect, useState } from "react";
import { CircleCheck } from "lucide-react";
import { listPeople } from "../../lib/api/accounts";
import { sendForReview, sendLeadForReview, type Task } from "../../lib/api/tasks";
import { useWorkspace } from "../../hooks/useWorkspace";
import { ROLE_LABELS } from "../../lib/auth/capabilities";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Field, FormError, inputClass } from "../ui/Field";

/** Pick a sales reviewer and send them the lead. The reason saved in the brief goes along as the note. */
export function SendForReview({
  accountId,
  workspaceId,
  reason,
  reviewedEvidenceCount,
  sentStatus,
  tasks,
  onSent,
}: {
  accountId: string;
  workspaceId: string;
  reason: string;
  reviewedEvidenceCount: number;
  /** Set once the lead was sent, e.g. "Sent by Sam on 3 May" */
  sentStatus: string | null;
  /** Tasks on this lead: sending completes the sender's own research task */
  tasks: Task[];
  onSent: () => void;
}) {
  const { can, user } = useWorkspace();
  const [reviewers, setReviewers] = useState<Array<{ userId: string; name: string; role: string }> | null>(null);
  const [reviewerId, setReviewerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSend = can("submit_review") && !sentStatus;

  useEffect(() => {
    if (!canSend) return;
    void listPeople(workspaceId)
      .then((r) =>
        setReviewers(
          r.people
            .filter((p) => p.role === "sales_reviewer" || p.role === "tenant_admin")
            .sort((a, b) => Number(a.role !== "sales_reviewer") - Number(b.role !== "sales_reviewer") || a.name.localeCompare(b.name)),
        ),
      )
      .catch((e) => {
        setReviewers([]);
        setError(e instanceof Error ? e.message : "Could not load the reviewers");
      });
  }, [workspaceId, canSend]);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const task = tasks.find(
        (t) => t.type === "research" && t.ownerUserId === user?.id && (t.status === "open" || t.status === "in_progress"),
      );
      const body = { workspaceId, note: reason, reviewerUserId: reviewerId };
      if (task) await sendForReview(task.id, body);
      else await sendLeadForReview(accountId, body);
      onSent();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send for review");
    } finally {
      setBusy(false);
    }
  }

  if (sentStatus) {
    return (
      <Card>
        <p className="flex items-center gap-2 text-[15px] font-semibold text-[var(--badge-green-fg)]">
          <CircleCheck size={20} aria-hidden /> {sentStatus}
        </p>
        <p className="mt-1 text-sm text-[var(--muted)]">Nothing more to do here. Press Next to see the sales decision.</p>
      </Card>
    );
  }
  if (!canSend) {
    return (
      <Card>
        <p className="text-sm text-[var(--muted)]">The researcher sends this lead to a sales reviewer. It hasn&apos;t been sent yet.</p>
      </Card>
    );
  }
  const blocked = reviewedEvidenceCount === 0 ? "Review at least one source first" : !reviewerId ? "Choose a reviewer" : null;
  return (
    <Card>
      <div className="space-y-5">
        <div>
          <p className="text-[13px] font-semibold text-[var(--foreground)]">What the reviewer reads first</p>
          <p className="mt-1.5 whitespace-pre-wrap rounded-[10px] bg-[var(--chip-bg)] px-4 py-3 text-sm text-[var(--foreground)]">{reason}</p>
        </div>
        {reviewers && !reviewers.length && !error ? (
          <p className="text-sm text-[var(--foreground)]">
            There are no sales reviewers in this workspace yet. A workspace admin can add one under Members.
          </p>
        ) : (
          <Field label="Who should review this lead?" hint="They get a task to accept, return or reject it.">
            <select className={inputClass} value={reviewerId} disabled={!reviewers} onChange={(e) => setReviewerId(e.target.value)}>
              <option value="">{reviewers ? "Choose a reviewer…" : "Loading…"}</option>
              {(reviewers ?? []).map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.userId === user?.id ? `Me (${p.name})` : `${p.name} (${ROLE_LABELS[p.role] ?? p.role})`}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" disabled={busy || Boolean(blocked)} onClick={() => void send()}>
            {busy ? "Sending…" : "Send for review"}
          </Button>
          {blocked ? <span className="text-sm text-[var(--muted)]">{blocked}</span> : null}
        </div>
        <FormError message={error} />
      </div>
    </Card>
  );
}
