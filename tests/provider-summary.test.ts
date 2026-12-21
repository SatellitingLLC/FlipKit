import { describe, expect, it } from "vitest";
import {
  getCaptureProviderStatus,
  getFeaturedAnalysisLabel,
  getProviderStatusLabel,
} from "@/components/providers/provider-summary";
import type { ProviderStatus, PublicConfig } from "@/lib/config/types";

function provider(id: string, options: { configured?: boolean } = {}): ProviderStatus {
  return {
    id,
    label: `Live ${id}`,
    configured: options.configured ?? true,
    note: "",
    envVars: [],
  } as unknown as ProviderStatus;
}

function providers(
  overrides: Partial<PublicConfig["providers"]> = {},
): PublicConfig["providers"] {
  return {
    ai: provider("opencode"),
    research: provider("ebay_browse"),
    listing: provider("opencode"),
    imageEnhancement: provider("sharp", { configured: true }),
    marketplace: provider("ebay"),
    ...overrides,
  };
}

describe("provider summary (live-only)", () => {
  it("reports configured status without demo state", () => {
    expect(getProviderStatusLabel(provider("opencode"))).toBe("Configured");
    expect(getProviderStatusLabel(provider("opencode", { configured: false }))).toBe(
      "Not configured",
    );
  });

  it("capture status reports missing live providers", () => {
    expect(getCaptureProviderStatus(providers())).toEqual({
      configured: true,
      label: "AI: Live opencode",
    });
    const missing = getCaptureProviderStatus(
      providers({
        ai: provider("openrouter", { configured: false }),
        listing: provider("openrouter", { configured: false }),
      }),
    );
    expect(missing.configured).toBe(false);
    expect(missing.label).toContain("AI analysis");
    expect(missing.label).toContain("listing writer");
  });

  it("labels featured analysis without demo branches", () => {
    expect(getFeaturedAnalysisLabel(null)).toBe("Ready to capture");
    expect(getFeaturedAnalysisLabel({})).toBe("Awaiting analysis");
    expect(getFeaturedAnalysisLabel({ aiAnalysis: {} })).toBe("AI analyzed");
  });
});
