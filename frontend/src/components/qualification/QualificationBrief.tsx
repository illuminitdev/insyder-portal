"use client";

import { useCallback, useEffect, useState } from "react";
import { BASIS_LABELS, FactEditor, FIELD_KEYS } from "./FactEditor";
import { ErrorState } from "../common/ErrorState";
import { LoadingState } from "../common/LoadingState";
import { StatusBadge } from "../common/StatusBadge";
import { useWorkspace } from "../../hooks/useWorkspace";
import { api } from "../../lib/api/client";
import type { Brief, Fact } from "../../lib/api/accounts";
import { formatDate } from "../../lib/utils/dates";
import { Badge } from "../ui/Badge";
import { Card } from "../ui/Card";
import { humanize } from "../ui/Field";

type QualResponse = {
  qualification: { version: number; rationale: string | null };
  facts: Fact[];
  history: Fact[];
};

/**
 * The qualification brief: the editor, then what is known so far with its basis and sources, and
 * superseded values. Used on the Qualification page and inside the account's step 4.
 */
export function QualificationBrief({
  workspaceId,
  accountId,
  brief,
  onSaved,
}: {
  workspaceId: string;
  accountId: string;
  /** The account brief (for evidence titles and acceptance state) */
  brief: Brief;
  onSaved?: () => void;
}) {
  const { can } = useWorkspace();
  const [data, setData] = useState<QualResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<QualResponse>(`/v1/accounts/${accountId}/qualification?workspaceId=${workspaceId}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, [accountId, workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <ErrorState message={error} />;
  if (!data) return <LoadingState label="Loading qualification…" />;

  const evidenceTitle = new Map(brief.evidence.map((e) => [e.id, e.sourceTitle || e.sourceUrl]));

  const known = FIELD_KEYS.map((key) => data.facts.find((f) => f.fieldKey === key)).filter(
    (f): f is Fact => Boolean(f && f.basis !== "unknown"),
  );
  const unknown = FIELD_KEYS.filter((key) => !known.some((f) => f.fieldKey === key));

  return (
    <div className="space-y-5">
      {can("qualify") ? (
        <FactEditor
          accountId={accountId}
          workspaceId={workspaceId}
          version={data.qualification.version}
          rationale={data.qualification.rationale}
          facts={data.facts}
          evidence={brief.evidence}
          onSaved={() => {
            void load();
            onSaved?.();
          }}
        />
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[16px]">What we know so far</h2>
          <StatusBadge status={brief.account.acceptanceState} />
        </div>
        <p className="mt-2 text-sm">
          <span className="font-semibold">Why it&apos;s worth sales time: </span>
          {data.qualification.rationale || <span className="text-[var(--muted)]">Not written yet</span>}
        </p>
        {known.length ? (
          <dl className="mt-4 divide-y divide-[var(--line)] text-sm">
            {known.map((f) => {
              const refs = JSON.parse(f.evidenceIdsJson) as string[];
              return (
                <div key={f.fieldKey} className="grid gap-1 py-2.5 sm:grid-cols-[220px_1fr]">
                  <dt className="font-semibold">{humanize(f.fieldKey)}</dt>
                  <dd>
                    <span>{f.value}</span>{" "}
                    <Badge tone={f.basis === "prospect_confirmed" ? "green" : f.basis === "source_observed" ? "blue" : "amber"}>
                      {BASIS_LABELS[f.basis]}
                    </Badge>
                    {refs.length ? (
                      <span className="block text-xs text-[var(--muted)]">
                        Sources: {refs.map((id) => evidenceTitle.get(id) ?? id).join("; ")}
                      </span>
                    ) : null}
                    {f.confirmationNote ? (
                      <span className="block text-xs text-[var(--muted)]">
                        Confirmation: {f.confirmationNote} ({formatDate(f.confirmedAt)})
                      </span>
                    ) : null}
                  </dd>
                </div>
              );
            })}
          </dl>
        ) : null}
        {unknown.length ? (
          <p className="mt-3 text-[13px] leading-relaxed text-[var(--muted)]">
            <span className="font-semibold">Not known yet ({unknown.length}): </span>
            {unknown.map(humanize).join(", ")}
          </p>
        ) : null}
      </Card>

      {data.history.length ? (
        <Card>
          <h2 className="text-[16px]">Superseded values</h2>
          <ul className="mt-3 space-y-1.5 text-sm text-[var(--muted)]">
            {[...data.history]
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .map((h) => (
                <li key={h.id}>
                  {formatDate(h.createdAt)} · {humanize(h.fieldKey)}: {h.value ?? "Unknown"} ({BASIS_LABELS[h.basis]})
                </li>
              ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
