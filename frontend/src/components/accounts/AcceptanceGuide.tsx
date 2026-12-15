"use client";

import { ArrowRight, Check } from "lucide-react";
import { Button } from "../ui/Button";
import type { AcceptanceStage } from "./AcceptanceHelp";

export type NextAction = {
  title: string;
  text: string;
  /** What the person can press now; empty when they're waiting for someone else */
  buttons: Array<{ label: string; onClick: () => void }>;
};

/** Always-visible guide above the lead's steps: how it gets accepted, who does what, and the one thing to do next. */
export function AcceptanceGuide({
  stages,
  next,
  viewing,
  canOpen,
  onOpen,
}: {
  stages: AcceptanceStage[];
  next: NextAction;
  /** The box whose work is shown below */
  viewing: AcceptanceStage["key"] | null;
  /** Finished steps and the current one can be opened; later ones can't yet */
  canOpen: (s: AcceptanceStage) => boolean;
  onOpen: (s: AcceptanceStage) => void;
}) {
  const currentIndex = stages.findIndex((s) => !s.done);
  const viewingIndex = stages.findIndex((s) => s.key === viewing);
  return (
    <section aria-label="How to get this lead accepted" className="rounded-[14px] border border-[var(--line)] bg-white p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[16px] font-semibold">How to get this lead accepted</h2>
        <p className="text-[13px] text-[var(--muted)]">
          Step {(viewingIndex >= 0 ? viewingIndex : currentIndex) + 1} of {stages.length}
        </p>
      </div>

      <ol className={`mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 ${stages.length > 5 ? "xl:grid-cols-6" : "xl:grid-cols-5"}`}>
        {stages.map((s, i) => {
          const current = i === currentIndex;
          const viewed = i === viewingIndex;
          return (
            <li key={s.key} aria-current={viewed ? "step" : undefined} className="flex">
              <button
                type="button"
                disabled={!canOpen(s)}
                title={canOpen(s) ? `Open: ${s.title}` : "Finish the steps before this one first"}
                onClick={() => onOpen(s)}
                className={`flex w-full items-start gap-3 rounded-[12px] border p-3 text-left transition enabled:hover:shadow-md disabled:cursor-not-allowed xl:flex-col xl:gap-2 ${
                  viewed
                    ? `border-[var(--brand)] shadow-[0_0_0_1px_var(--brand)] ${s.done ? "bg-emerald-50/60" : "bg-white"}`
                    : s.done
                      ? "border-emerald-200 bg-emerald-50/60"
                      : "border-[var(--line)] bg-white"
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ${
                    s.done
                      ? "bg-emerald-600 text-white"
                      : current
                        ? "bg-[var(--brand)] text-[var(--on-brand)]"
                        : "border border-[var(--line)] text-[var(--muted)]"
                  }`}
                >
                  {s.done ? <Check size={14} strokeWidth={3} aria-label="Done" /> : i + 1}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold leading-snug text-[var(--foreground)]">{s.short}</span>
                  <span className="mt-0.5 block text-[12px] text-[var(--muted)]">{s.owner}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="mt-4 flex flex-col gap-3 rounded-[12px] bg-[var(--brand-tint)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-[var(--foreground)]">{next.title}</p>
          <p className="mt-0.5 max-w-2xl text-[13px] leading-relaxed text-[var(--foreground)]">{next.text}</p>
        </div>
        {next.buttons.length ? (
          <div className="flex shrink-0 flex-wrap gap-2">
            {next.buttons.map((b, i) => (
              <Button key={b.label} variant={i === 0 ? "primary" : "secondary"} onClick={b.onClick}>
                {b.label}
                {i === 0 ? <ArrowRight size={15} className="ml-1.5" aria-hidden /> : null}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
