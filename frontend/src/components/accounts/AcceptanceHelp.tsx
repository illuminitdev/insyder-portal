"use client";

import { Check, Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type AcceptanceStage = {
  key: "research" | "people" | "brief" | "send" | "accept" | "contact";
  title: string;
  /** A few words, for the guide's narrow columns */
  short: string;
  /** Who does it, e.g. "Researcher or SDR" */
  owner: string;
  done: boolean;
};

/**
 * The (i) beside the accept step: how a lead gets accepted, who does each part and where this
 * lead is now. Opens on hover with a mouse; a click, tap or Enter keeps it open.
 */
export function AcceptanceHelp({ stages, note }: { stages: AcceptanceStage[]; note?: string | null }) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dropUp, setDropUp] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const open = hovered || pinned;
  const currentIndex = stages.findIndex((s) => !s.done);

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setHovered(false);
      setPinned(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  /** Open upwards when there isn't room below */
  function place() {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom;
    setDropUp(below < 420 && rect.top > below);
  }

  return (
    <div
      ref={box}
      className="relative inline-flex"
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        if (!open) place();
        setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <button
        type="button"
        aria-label="How a lead gets accepted"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          if (!open) place();
          setPinned((p) => !p);
          if (pinned) setHovered(false);
        }}
        className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--brand-active)] transition hover:bg-[var(--chip-bg)]"
      >
        <Info size={16} aria-hidden />
      </button>

      {open ? (
        // The padding bridges the gap to the button, so moving the mouse across doesn't close it
        <div
          className={`fixed inset-x-2 bottom-2 z-50 sm:absolute sm:inset-x-auto sm:-left-3 sm:z-40 sm:w-[360px] ${
            dropUp ? "sm:bottom-full sm:pb-2" : "sm:bottom-auto sm:top-full sm:pt-2"
          }`}
        >
          <div
            role="dialog"
            aria-label="How a lead gets accepted"
            className="rounded-[14px] border border-[var(--line)] bg-white p-4 text-left shadow-[0_18px_48px_-12px_rgba(23,44,64,0.28)]"
          >
            <p className="text-[14px] font-semibold text-[var(--foreground)]">How a lead gets accepted</p>
            <ol className="mt-3 space-y-3">
              {stages.map((s, i) => {
                const current = i === currentIndex;
                return (
                  <li key={s.key} className="flex items-start gap-3" aria-current={current ? "step" : undefined}>
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                        s.done
                          ? "bg-[var(--badge-green-bg)] text-[var(--badge-green-fg)]"
                          : current
                            ? "bg-[var(--brand)] text-[var(--on-brand)]"
                            : "border border-[var(--line)] text-[var(--muted)]"
                      }`}
                    >
                      {s.done ? <Check size={13} strokeWidth={2.5} aria-label="Done" /> : i + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 text-[13px] font-semibold text-[var(--foreground)]">
                        {s.title}
                        {current ? (
                          <span className="rounded bg-[var(--brand)] px-1.5 py-px text-[10px] text-[var(--on-brand)]">You are here</span>
                        ) : null}
                      </span>
                      <span className="block text-[12px] text-[var(--muted)]">{s.owner}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="mt-3 border-t border-[var(--line)] pt-3 text-[12px] text-[var(--muted)]">
              {note ? <span className="mb-1 block font-semibold text-[var(--foreground)]">{note}</span> : null}A tenant admin can do
              every step.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
