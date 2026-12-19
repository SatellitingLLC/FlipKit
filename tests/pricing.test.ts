import { describe, expect, it } from "vitest";
import { buildDemoResearch } from "@/features/research/demo-provider";
import {
  DEFAULT_FIXED_FEE_CENTS,
  DEFAULT_MARKETPLACE_FEE_RATE,
  calculatePricing,
  charmPrice,
  computeResearchStats,
  percentile,
  quoteAtPrice,
} from "@/features/research/pricing";
import type { MarketComp } from "@/features/research/types";

const NOW = new Date("2026-12-18T12:00:00.000Z");

function cameraResearch() {
  return buildDemoResearch(
    {
      query: "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
      category: "Cameras & Photo > Film Cameras",
      conditionGrade: "good",
    },
    NOW,
  );
}

describe("pricing math", () => {
  it("rounds charm prices to confident .99 endings", () => {
    expect(charmPrice(18900)).toBe(18899);
    expect(charmPrice(18760)).toBe(18799);
    expect(charmPrice(0)).toBe(99);
    expect(charmPrice(320)).toBe(299);
  });

  it("computes percentiles with linear interpolation", () => {
    const values = [10, 20, 30, 40];
    expect(percentile(values, 0)).toBe(10);
    expect(percentile(values, 0.5)).toBe(25);
    expect(percentile(values, 1)).toBe(40);
    expect(percentile([], 0.5)).toBe(0);
  });

  it("quotes fees, net proceeds, profit, margin, and break-even", () => {
    const quote = quoteAtPrice(10000, 3000);
    expect(quote.estimatedFeeCents).toBe(1355);
    expect(quote.netProceedsCents).toBe(8645);
    expect(quote.profitCents).toBe(5645);
    expect(quote.marginPercent).toBeCloseTo(0.5645, 4);
    expect(quote.breakEvenCents).toBe(3493);
    expect(quote.marketplaceFeeRate).toBe(DEFAULT_MARKETPLACE_FEE_RATE);
    expect(quote.fixedFeeCents).toBe(DEFAULT_FIXED_FEE_CENTS);
  });

  it("handles zero prices without dividing by zero", () => {
    const quote = quoteAtPrice(0, 1500);
    expect(quote.estimatedFeeCents).toBe(0);
    expect(quote.marginPercent).toBe(0);
    expect(quote.profitCents).toBe(-1500);
  });

  it("returns empty stats for no comps", () => {
    expect(computeResearchStats([])).toEqual({
      count: 0,
      lowCents: 0,
      medianCents: 0,
      highCents: 0,
      averageCents: 0,
      averageDaysToSell: null,
      sellThroughRate: null,
    });
  });

  it("computes stats from a comp list", () => {
    const comps: MarketComp[] = [1000, 2000, 3000, 4000, 5000].map(
      (priceCents, index) => ({
        id: `c-${index}`,
        title: `Comp ${index}`,
        priceCents,
        currency: "USD",
        condition: "Good",
        kind: "sold",
        date: null,
        platform: "eBay",
        url: null,
        matchScore: 0.9,
      }),
    );
    const stats = computeResearchStats(comps);
    expect(stats.count).toBe(5);
    expect(stats.medianCents).toBe(3000);
    expect(stats.lowCents).toBe(2000);
    expect(stats.highCents).toBe(4000);
    expect(stats.averageCents).toBe(3000);
  });

  it("builds a condition-adjusted recommendation from demo research", () => {
    const research = cameraResearch();
    expect(research.demo).toBe(true);
    expect(research.stats.count).toBe(6);
    expect(research.stats.medianCents).toBe(18600);

    const pricing = calculatePricing({
      research,
      conditionGrade: "good",
      costBasisCents: 6500,
      now: NOW,
    });
    expect(pricing.recommendedCents).toBe(charmPrice(18600));
    expect(pricing.quickSaleCents).toBeLessThan(pricing.recommendedCents);
    expect(pricing.highCents).toBeGreaterThan(pricing.recommendedCents);
    expect(pricing.conditionMultiplier).toBe(1);
    expect(pricing.compCount).toBe(6);
    expect(pricing.researchSource).toBe("demo");
    expect(pricing.estimatedFeeCents).toBe(
      Math.round(pricing.recommendedCents * DEFAULT_MARKETPLACE_FEE_RATE) +
        DEFAULT_FIXED_FEE_CENTS,
    );
    expect(pricing.profitCents).toBe(pricing.netProceedsCents - 6500);
    expect(pricing.rationale.join(" ")).toContain("demo sold comps");
    expect(pricing.calculatedAt).toBe(NOW.toISOString());
  });

  it("applies condition multipliers relative to good", () => {
    const research = cameraResearch();
    const base = { research, costBasisCents: 0, now: NOW };
    const likeNew = calculatePricing({ ...base, conditionGrade: "like_new" });
    const good = calculatePricing({ ...base, conditionGrade: "good" });
    const parts = calculatePricing({ ...base, conditionGrade: "for_parts" });
    expect(likeNew.recommendedCents).toBeGreaterThan(good.recommendedCents);
    expect(parts.recommendedCents).toBeLessThan(good.recommendedCents);
    expect(parts.conditionMultiplier).toBe(0.45);
  });

  it("falls back gracefully when there are no comps", () => {
    const emptyResearch = {
      ...cameraResearch(),
      stats: computeResearchStats([]),
      comps: [],
    };
    const pricing = calculatePricing({
      research: emptyResearch,
      conditionGrade: "good",
      costBasisCents: 0,
      now: NOW,
    });
    expect(pricing.recommendedCents).toBe(999);
    expect(pricing.rationale[0]).toContain("No comparable listings");
  });

  it("is deterministic for the same inputs and clock", () => {
    const first = calculatePricing({
      research: cameraResearch(),
      conditionGrade: "good",
      costBasisCents: 6500,
      now: NOW,
    });
    const second = calculatePricing({
      research: cameraResearch(),
      conditionGrade: "good",
      costBasisCents: 6500,
      now: NOW,
    });
    expect(first).toEqual(second);
  });
});
