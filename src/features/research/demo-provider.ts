import { buildDemoComps, detectDemoProfile } from "@/features/demo/demo-catalog";
import { computeResearchStats } from "./pricing";
import type { MarketResearch, MarketResearchProvider, ResearchInput } from "./types";

/**
 * Deterministic demo research provider. Returns clearly labeled synthetic sold comps
 * from FlipKit's demo catalog; it never contacts a marketplace.
 */
export class DemoMarketResearchProvider implements MarketResearchProvider {
  readonly id = "demo";
  readonly label = "Demo comps";
  readonly demo = true;

  async research(input: ResearchInput): Promise<MarketResearch> {
    return buildDemoResearch(input);
  }
}

export const demoResearchProvider = new DemoMarketResearchProvider();

export function buildDemoResearch(
  input: ResearchInput,
  now = new Date(),
): MarketResearch {
  const query = input.query.trim();
  const lookup = `${query} ${input.category}`.trim();
  const profile = detectDemoProfile(lookup);
  const comps = buildDemoComps(profile, now);
  const stats = {
    ...computeResearchStats(comps),
    averageDaysToSell: profile.averageDaysToSell,
    sellThroughRate: profile.sellThroughRate,
  };
  return {
    source: "demo",
    demo: true,
    compType: "sold",
    query: query || profile.title,
    currency: "USD",
    generatedAt: now.toISOString(),
    stats,
    comps,
    disclaimer:
      "Demo comps — synthetic sold listings generated deterministically from FlipKit's sample catalog. They are not live eBay data and should not be used for real pricing decisions.",
  };
}
