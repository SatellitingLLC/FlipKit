import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CAPTURE_PROGRESS_STEPS,
  CaptureProgress,
  getCaptureProgress,
} from "@/app/(app)/inventory/new/capture-progress";

describe("capture progress accessibility", () => {
  it("computes stage progress values and value text", () => {
    const saving = getCaptureProgress("saving");
    expect(saving.percent).toBe(13);
    expect(saving.valueText).toBe("Storing your photos: 13%");

    const analyzing = getCaptureProgress("analyzing");
    expect(analyzing.index).toBe(2);
    expect(analyzing.percent).toBe(38);
    expect(analyzing.valueText).toBe("Analyzing the item: 38%");

    const finalizing = getCaptureProgress("finalizing");
    expect(finalizing.percent).toBe(100);
    expect(finalizing.valueText).toBe("Finishing up: 100%");
    expect(CAPTURE_PROGRESS_STEPS).toHaveLength(8);
  });

  it("renders focusable heading, busy region, and progressbar ARIA attributes", () => {
    const html = renderToStaticMarkup(
      React.createElement(CaptureProgress, { currentStage: "analyzing" }),
    );
    expect(html).toContain('data-testid="capture-progress"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-testid="capture-progress-label"');
    expect(html).toMatch(
      /data-testid="capture-progress-label"[^>]*tabindex="-1"|tabindex="-1"[^>]*data-testid="capture-progress-label"/,
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="100"');
    expect(html).toContain('aria-valuenow="38"');
    expect(html).toContain('aria-valuetext="Analyzing the item: 38%"');
  });
});
