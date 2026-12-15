"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { api } from "../../lib/api/client";
import type { EvidenceItem, Fact } from "../../lib/api/accounts";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Field, FormError, FormNotice, humanize, inputClass } from "../ui/Field";

export const FIELD_KEYS = [
  "workload_use_case",
  "current_environment",
  "refresh_driver",
  "buying_timeframe",
  "stakeholders",
  "procurement_route",
  "incumbent_partner",
  "indicative_scope",
  "budget_status",
  "location",
  "incumbent_hardware",
  "deployment_model",
];

export const BASIS_LABELS: Record<string, string> = {
  unknown: "Unknown",
  research_hypothesis: "Research hypothesis",
  source_observed: "Observed in a source",
  prospect_confirmed: "Confirmed by the prospect",
};

function CardTitle({ title, done }: { title: string; done: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-[15px]">{title}</h3>
      <Badge tone={done ? "green" : "amber"}>{done ? "Done" : "Needed"}</Badge>
    </div>
  );
}

/** Plain-language help for each fact: what it means, with an example */
const FIELD_HELP: Record<string, { hint: string; example: string }> = {
  workload_use_case: { hint: "What they would use your product or service for.", example: "Running their new online ordering system" },
  current_environment: { hint: "What they use today.", example: "Servers in their own office" },
  refresh_driver: { hint: "Why they might change or buy now.", example: "Opening a second site in spring" },
  buying_timeframe: { hint: "When they might buy.", example: "Next 3 to 6 months" },
  stakeholders: { hint: "Who decides or influences the purchase.", example: "Head of IT and the finance director" },
  procurement_route: { hint: "How they buy.", example: "Public tender" },
  incumbent_partner: { hint: "The supplier they work with now.", example: "A local IT services company" },
  indicative_scope: { hint: "How big the project could be.", example: "About 50 users across two offices" },
  budget_status: { hint: "Whether money has been set aside.", example: "Budget approved for this year" },
  location: { hint: "Where the work or delivery would be.", example: "Leeds, UK" },
  incumbent_hardware: { hint: "The equipment they have now.", example: "Five-year-old rack servers" },
  deployment_model: { hint: "How they would want it delivered or hosted.", example: "Hosted in the cloud" },
};

/** "How do you know?" choices, the easiest first */
const BASIS_OPTIONS = [
  { key: "research_hypothesis", hint: "Your best guess from the research" },
  { key: "source_observed", hint: "You can point to a source" },
  { key: "prospect_confirmed", hint: "Someone at the company told you" },
  { key: "unknown", hint: "Nobody knows yet" },
];

export function FactEditor({
  accountId,
  workspaceId,
  version,
  rationale,
  facts,
  evidence,
  onSaved,
}: {
  accountId: string;
  workspaceId: string;
  version: number;
  rationale: string | null;
  facts: Fact[];
  evidence: EvidenceItem[];
  onSaved: () => void;
}) {
  const [fieldKey, setFieldKey] = useState(FIELD_KEYS[0]!);
  const [value, setValue] = useState("");
  const [basis, setBasis] = useState("research_hypothesis");
  const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
  const [confirmationNote, setConfirmationNote] = useState("");
  const [rationaleText, setRationaleText] = useState(rationale ?? "");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rationaleState, setRationaleState] = useState<"idle" | "saving" | "saved">("idle");

  // Load the current value of the chosen field for editing
  useEffect(() => {
    const current = facts.find((f) => f.fieldKey === fieldKey);
    setValue(current?.value ?? "");
    // Nothing recorded yet: start on "hypothesis" so there is somewhere to type; it claims the least
    setBasis(current && current.basis !== "unknown" ? current.basis : "research_hypothesis");
    setEvidenceIds(current ? (JSON.parse(current.evidenceIdsJson) as string[]) : []);
    setConfirmationNote("");
  }, [fieldKey, facts]);

  useEffect(() => setRationaleText(rationale ?? ""), [rationale]);

  /** Returns true when the save succeeded. */
  async function save(body: Record<string, unknown>, done: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api<{ version: number; reopenedForReview: boolean }>(
        `/v1/accounts/${accountId}/qualification?workspaceId=${workspaceId}`,
        { method: "PATCH", body: JSON.stringify({ expectedVersion: version, ...body }) },
      );
      setNotice(
        res.reopenedForReview
          ? `${done} This was a material change, so the accepted brief has been sent back for re-review.`
          : done,
      );
      onSaved();
      return true;
    } catch (err) {
      setError(
        err instanceof Error && /version|concurrent/i.test(err.message)
          ? "Someone else saved this brief first. The latest version has been loaded — check it and try again."
          : err instanceof Error
            ? err.message
            : "Save failed",
      );
      if (err instanceof Error && /version|concurrent/i.test(err.message)) onSaved();
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setRationaleState("saving");
            void save({ rationale: rationaleText }, "Reason saved.").then((ok) =>
              setRationaleState(ok ? "saved" : "idle"),
            );
          }}
        >
          <CardTitle title="Why is this lead worth sales time?" done={Boolean(rationale?.trim())} />
          <Field label="One or two lines is enough">
            <textarea
              id="brief-rationale"
              className={inputClass}
              rows={3}
              value={rationaleText}
              onChange={(e) => {
                setRationaleText(e.target.value);
                setRationaleState("idle");
              }}
              placeholder="e.g. Opening a new Leeds data centre in Q1; current servers are five years old"
            />
          </Field>
          <Button
            type="submit"
            disabled={busy || !rationaleText.trim() || rationaleState === "saved"}
            className={
              rationaleState === "saved"
                ? "!border-[var(--badge-green-bg)] !bg-[var(--badge-green-bg)] !text-[var(--badge-green-fg)] !opacity-100"
                : undefined
            }
          >
            <span className="inline-flex items-center gap-1.5">
              {rationaleState === "saved" ? <Check size={16} aria-hidden /> : null}
              {rationaleState === "saving" ? "Saving…" : rationaleState === "saved" ? "Saved" : "Save reason"}
            </span>
          </Button>
        </form>
      </Card>

      <Card>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save(
              {
                facts: [
                  {
                    fieldKey,
                    value: basis === "unknown" ? null : value.trim() || null,
                    basis,
                    evidenceIds: basis === "source_observed" ? evidenceIds : undefined,
                    confirmationNote: basis === "prospect_confirmed" ? confirmationNote : undefined,
                  },
                ],
              },
              `${humanize(fieldKey)} saved.`,
            );
          }}
        >
          <CardTitle title="What do you know about the company?" done={facts.some((f) => f.basis !== "unknown")} />
          <p className="text-[13px] text-[var(--muted)]">
            Add at least one fact. The rest can stay unknown: never make up a budget, supplier, person or plan.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Fact" hint={FIELD_HELP[fieldKey]?.hint}>
              <select id="brief-fact-field" className={inputClass} value={fieldKey} onChange={(e) => setFieldKey(e.target.value)}>
                {FIELD_KEYS.map((f) => (
                  <option key={f} value={f}>
                    {humanize(f)}
                    {facts.some((x) => x.fieldKey === f && x.basis !== "unknown") ? " ✓" : ""}
                  </option>
                ))}
              </select>
            </Field>
            {basis !== "unknown" ? (
              <Field label="What you know">
                <input
                  className={inputClass}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder={`e.g. ${FIELD_HELP[fieldKey]?.example ?? ""}`}
                />
              </Field>
            ) : null}
          </div>
          <fieldset>
            <legend className="text-xs font-semibold text-[var(--muted)]">How do you know?</legend>
            <div className="mt-1.5 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {BASIS_OPTIONS.map((o) => (
                <label
                  key={o.key}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition ${
                    basis === o.key ? "border-[var(--brand)] bg-[var(--brand-tint)]" : "border-[var(--line)] bg-white hover:border-[var(--input-border)]"
                  }`}
                >
                  <input
                    type="radio"
                    name="fact-basis"
                    className="mt-1 accent-[var(--brand)]"
                    checked={basis === o.key}
                    onChange={() => setBasis(o.key)}
                  />
                  <span>
                    <span className="block text-[13px] font-semibold text-[var(--foreground)]">{BASIS_LABELS[o.key]}</span>
                    <span className="block text-[12px] text-[var(--muted)]">{o.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {basis === "source_observed" ? (
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold text-[var(--muted)]">Supporting evidence (required)</legend>
              {evidence.length ? (
                evidence.map((ev) => (
                  <label key={ev.id} className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={evidenceIds.includes(ev.id)}
                      onChange={(e) =>
                        setEvidenceIds((ids) => (e.target.checked ? [...ids, ev.id] : ids.filter((i) => i !== ev.id)))
                      }
                    />
                    <span>{ev.sourceTitle || ev.sourceUrl}</span>
                  </label>
                ))
              ) : (
                <p className="text-sm text-[var(--muted)]">No evidence on this account yet — run research first.</p>
              )}
            </fieldset>
          ) : null}
          {basis === "prospect_confirmed" ? (
            <Field
              label="Confirmation note (required): who said what, and when"
            >
              <textarea
                className={inputClass}
                rows={2}
                value={confirmationNote}
                onChange={(e) => setConfirmationNote(e.target.value)}
                placeholder="e.g. Jane Smith (IT Director) on a call on 14 Oct said the refresh is budgeted for Q2"
              />
            </Field>
          ) : null}
          <FormError message={error} />
          <FormNotice message={notice} />
          <Button
            type="submit"
            variant="primary"
            disabled={
              busy ||
              (basis !== "unknown" && !value.trim()) ||
              (basis === "source_observed" && !evidenceIds.length) ||
              (basis === "prospect_confirmed" && !confirmationNote.trim())
            }
          >
            Save fact
          </Button>
        </form>
      </Card>
    </div>
  );
}
