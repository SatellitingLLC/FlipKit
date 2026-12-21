import type {
  AiAnalysis,
  AiAnalysisProvider,
  AnalysisInput,
} from "@/features/analysis/types";
import { computeResearchStats } from "@/features/research/pricing";
import type {
  MarketComp,
  MarketResearch,
  MarketResearchProvider,
  ResearchInput,
} from "@/features/research/types";

export const LIVE_FIXTURE_NOW = new Date("2026-12-18T12:00:00.000Z");

export function makeLiveAnalysis(overrides: Partial<AiAnalysis> = {}): AiAnalysis {
  return {
    source: "opencode",
    generatedAt: LIVE_FIXTURE_NOW.toISOString(),
    profileId: "opencode",
    identification: {
      title: "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
      brand: "Nikon",
      model: "FG-20",
      category: "Cameras & Photo > Film Cameras",
      confidence: 0.92,
      description:
        "A clean 35mm film camera with a 50mm prime lens in good used condition.",
    },
    condition: {
      grade: "good",
      score: 7,
      confidence: 0.82,
      summary: "Light cosmetic wear; controls move smoothly.",
      defects: ["Minor base scuff"],
      positives: ["Clean glass"],
      recommendations: ["Photograph the lens"],
    },
    attributes: { Brand: "Nikon", Model: "FG-20", Color: "Black" },
    keywords: ["nikon fg-20", "film camera"],
    photoNotes: ["Lens is clearly visible"],
    disclaimer: "AI-generated test fixture analysis.",
    ...overrides,
  };
}

export function makeLiveResearch(options?: {
  now?: Date;
  comps?: MarketComp[];
  compType?: "sold" | "active";
  query?: string;
}): MarketResearch {
  const now = options?.now ?? LIVE_FIXTURE_NOW;
  const comps: MarketComp[] =
    options?.comps ??
    [15000, 17000, 18500, 18700, 20000, 22000].map((priceCents, index) => ({
      id: `ebay-${index + 1}`,
      title: `Nikon FG-20 comparable ${index + 1}`,
      priceCents,
      currency: "USD",
      condition: "Good",
      kind: options?.compType ?? "active",
      date: null,
      platform: "eBay",
      url: null,
      matchScore: 0.92 - index * 0.03,
    }));
  return {
    source: "ebay_browse",
    compType: options?.compType ?? "active",
    query: options?.query ?? "Nikon FG-20 35mm Film Camera",
    currency: "USD",
    generatedAt: now.toISOString(),
    stats: computeResearchStats(comps),
    comps,
    disclaimer: "Live eBay active listings test fixture.",
  };
}

export function liveAnalysisProvider(
  analyze: (input: AnalysisInput) => Promise<AiAnalysis> = async () => makeLiveAnalysis(),
): AiAnalysisProvider {
  return {
    id: "opencode",
    label: "OpenCode Console vision analysis",
    analyze,
  };
}

export function liveResearchProvider(
  research: (input: ResearchInput) => Promise<MarketResearch> = async () =>
    makeLiveResearch(),
): MarketResearchProvider {
  return {
    id: "ebay_browse",
    label: "eBay Browse API",
    research,
  };
}
