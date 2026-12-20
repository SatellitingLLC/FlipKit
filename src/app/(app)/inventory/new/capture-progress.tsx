"use client";

import { Check, Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { Card } from "@/components/ui/card";
import type { CaptureStage } from "@/features/capture/capture-service";
import { describePipelineStage } from "@/features/inventory/pipeline";
import { cn } from "@/lib/utils";

export const CAPTURE_PROGRESS_STEPS: Array<{
  stage: CaptureStage;
  label: string;
  detail: string;
}> = [
  {
    stage: "saving",
    label: "Storing your photos",
    detail: "Originals are saved to your private inventory vault.",
  },
  {
    stage: "enhancing",
    label: "Polishing photos",
    detail: "Auto-rotate, balanced exposure, gentle sharpen with Sharp.",
  },
  {
    stage: "analyzing",
    label: "Analyzing the item",
    detail: describePipelineStage("analyzing"),
  },
  {
    stage: "researching",
    label: "Researching comps",
    detail: describePipelineStage("researching"),
  },
  {
    stage: "pricing",
    label: "Calculating price",
    detail: describePipelineStage("pricing"),
  },
  {
    stage: "shipping",
    label: "Planning shipping",
    detail: describePipelineStage("shipping"),
  },
  {
    stage: "drafting",
    label: "Writing your listing",
    detail: describePipelineStage("drafting"),
  },
  {
    stage: "finalizing",
    label: "Finishing up",
    detail: describePipelineStage("finalizing"),
  },
];

export type CaptureProgressInfo = {
  index: number;
  total: number;
  percent: number;
  label: string;
  detail: string;
  valueText: string;
};

export function getCaptureProgress(stage: CaptureStage): CaptureProgressInfo {
  const foundIndex = CAPTURE_PROGRESS_STEPS.findIndex((step) => step.stage === stage);
  const index = Math.max(0, foundIndex);
  const step = CAPTURE_PROGRESS_STEPS[index] ?? CAPTURE_PROGRESS_STEPS[0]!;
  const percent = Math.round(((index + 1) / CAPTURE_PROGRESS_STEPS.length) * 100);
  return {
    index,
    total: CAPTURE_PROGRESS_STEPS.length,
    percent,
    label: step.label,
    detail: step.detail,
    valueText: `${step.label}: ${percent}%`,
  };
}

export function CaptureProgress({ currentStage }: { currentStage: CaptureStage }) {
  const current = getCaptureProgress(currentStage);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <section
      className="mx-auto mt-8 max-w-2xl animate-enter"
      aria-labelledby="capture-progress-heading"
      aria-busy="true"
      data-testid="capture-progress"
    >
      <Card className="overflow-hidden">
        <div className="gradient-forest p-6 text-paper sm:p-8">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-white/10">
              <Loader2 className="size-5 animate-spin text-lime" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[11px] font-extrabold tracking-[0.18em] text-lime uppercase">
                Working on it
              </p>
              <h2
                ref={headingRef}
                tabIndex={-1}
                className="mt-0.5 rounded-md font-display text-[26px] leading-tight font-semibold"
                data-testid="capture-progress-label"
              >
                {current.label}…
              </h2>
            </div>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-paper/80">{current.detail}</p>
          <div
            className="mt-5 h-2 overflow-hidden rounded-full bg-white/20"
            role="progressbar"
            aria-label="Item capture progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={current.percent}
            aria-valuetext={current.valueText}
            data-testid="capture-progressbar"
          >
            <div
              aria-hidden="true"
              className="h-full rounded-full bg-lime transition-[width] duration-500"
              style={{ width: `${current.percent}%` }}
            />
          </div>
          <p
            className="tabular mt-2 text-right text-[11px] font-semibold text-paper/80"
            aria-hidden="true"
          >
            {current.percent}%
          </p>
        </div>
        <ol className="divide-y divide-line/70 p-2 sm:p-3">
          {CAPTURE_PROGRESS_STEPS.map((step, index) => {
            const done = index < current.index;
            const active = index === current.index;
            return (
              <li key={step.stage} className="flex items-center gap-3 px-3 py-3">
                <span
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold transition-colors",
                    done && "border-success/20 bg-success-soft text-success",
                    active && "border-forest bg-forest text-lime",
                    !done && !active && "border-control bg-canvas text-muted",
                  )}
                >
                  {done ? (
                    <Check className="size-3.5" aria-hidden="true" />
                  ) : active ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    index + 1
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-sm font-bold",
                      active ? "text-ink" : done ? "text-ink/80" : "text-muted",
                    )}
                  >
                    {step.label}
                    {done ? <span className="sr-only"> (completed)</span> : null}
                    {active ? <span className="sr-only"> (in progress)</span> : null}
                  </p>
                  {active ? (
                    <p className="mt-0.5 text-xs text-muted">{step.detail}</p>
                  ) : null}
                </div>
                {done ? (
                  <span className="text-[11px] font-bold text-success">Done</span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </Card>
      <p className="mt-4 text-center text-xs text-muted">
        Keep this tab open. Your item is saved as soon as the first step finishes; you can
        finish any remaining steps from the item page if something interrupts.
      </p>
    </section>
  );
}
