import { describe, expect, it } from "vitest";
import {
  getCaptureProviderBadge,
  getDemoProviderKeys,
  getFeaturedAnalysisLabel,
  getItemProviderMode,
  hasDemoProviders,
  isLiveMarketplace,
} from "@/components/providers/provider-summary";
import type { ProviderStatus, PublicConfig } from "@/lib/config/types";

function provider(
  id: string,
  options: { demo?: boolean; configured?: boolean } = {},
): ProviderStatus {
  return {
    id,
    label: options.demo ? `Demo ${id}` : `Live ${id}`,
    demo: options.demo ?? false,
    configured: options.configured ?? true,
    note: "",
    envVars: [],
  };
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

describe("provider summary", () => {
  it("detects demo providers across all provider entries", () => {
    const mixed = providers({
      ai: provider("demo", { demo: true }),
      listing: provider("demo", { demo: true }),
      marketplace: provider("demo", { demo: true }),
    });
    expect(getDemoProviderKeys(mixed)).toEqual(["ai", "listing", "marketplace"]);
    expect(hasDemoProviders(mixed)).toBe(true);
    expect(hasDemoProviders(providers())).toBe(false);
    expect(isLiveMarketplace(mixed)).toBe(false);
    expect(isLiveMarketplace(providers())).toBe(true);
  });

  it("capture badge includes listing and marketplace demo status", () => {
    expect(getCaptureProviderBadge(providers())).toEqual({
      demo: false,
      label: "AI: Live opencode",
    });
    const allDemo = getCaptureProviderBadge(
      providers({
        ai: provider("demo", { demo: true }),
        research: provider("demo", { demo: true }),
        listing: provider("demo", { demo: true }),
        marketplace: provider("demo", { demo: true }),
      }),
    );
    expect(allDemo.demo).toBe(true);
    expect(allDemo.label).toBe("Demo: AI, comps, writer, marketplace");

    const listingOnly = getCaptureProviderBadge(
      providers({ listing: provider("demo", { demo: true }) }),
    );
    expect(listingOnly.label).toContain("writer");
    const marketplaceOnly = getCaptureProviderBadge(
      providers({ marketplace: provider("demo", { demo: true }) }),
    );
    expect(marketplaceOnly.label).toContain("marketplace");
  });

  it("unanalyzed featured items are not labeled demo analysis", () => {
    expect(getFeaturedAnalysisLabel(null)).toBe("Ready to capture");
    expect(getFeaturedAnalysisLabel({})).toBe("Awaiting analysis");
    expect(getFeaturedAnalysisLabel({ aiAnalysis: { demo: true } })).toBe(
      "Demo analysis",
    );
    expect(getFeaturedAnalysisLabel({ aiAnalysis: { demo: false } })).toBe("AI analyzed");
  });

  it("item provider mode considers analysis, research, listing, and publication", () => {
    expect(getItemProviderMode({}, providers()).label).toBe("Live providers");
    expect(getItemProviderMode({ research: { demo: true } }, providers()).label).toBe(
      "Demo providers",
    );
    expect(getItemProviderMode({ listing: { demo: true } }, providers()).label).toBe(
      "Demo providers",
    );
    expect(
      getItemProviderMode({ publication: { mode: "demo" } }, providers()).label,
    ).toBe("Demo providers");
    expect(
      getItemProviderMode(
        { aiAnalysis: { demo: false } },
        providers({ ai: provider("demo", { demo: true }) }),
      ).label,
    ).toBe("Live providers");
  });
});
