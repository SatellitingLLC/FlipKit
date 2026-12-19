import { conditionGradeMeta, type ConditionGrade } from "@/features/condition/types";
import type {
  MarketComp,
  MarketResearch,
  MarketResearchStats,
  PriceQuote,
  PricingRecommendation,
  ResearchSource,
} from "./types";

export const DEFAULT_MARKETPLACE_FEE_RATE = 0.1325;
export const DEFAULT_FIXED_FEE_CENTS = 30;

export function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const index = (sortedAsc.length - 1) * Math.min(1, Math.max(0, p));
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const lowerValue = sortedAsc[lower] ?? 0;
  const upperValue = sortedAsc[upper] ?? lowerValue;
  if (lower === upper) return lowerValue;
  return lowerValue + (upperValue - lowerValue) * (index - lower);
}

function roundToNearest(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/** Rounds to a confident charm price ending in .99 (or .49 for tiny amounts). */
export function charmPrice(cents: number): number {
  if (cents <= 0) return 99;
  if (cents < 500) return Math.max(49, Math.round(cents / 50) * 50 - 1);
  return Math.max(99, Math.round(cents / 100) * 100 - 1);
}

export function computeResearchStats(comps: MarketComp[]): MarketResearchStats {
  if (comps.length === 0) {
    return {
      count: 0,
      lowCents: 0,
      medianCents: 0,
      highCents: 0,
      averageCents: 0,
      averageDaysToSell: null,
      sellThroughRate: null,
    };
  }
  const prices = comps.map((c) => c.priceCents).sort((a, b) => a - b);
  const sum = prices.reduce((total, price) => total + price, 0);
  return {
    count: comps.length,
    lowCents: roundToNearest(percentile(prices, 0.25), 50),
    medianCents: roundToNearest(percentile(prices, 0.5), 50),
    highCents: roundToNearest(percentile(prices, 0.75), 50),
    averageCents: roundToNearest(sum / prices.length, 50),
    averageDaysToSell: null,
    sellThroughRate: null,
  };
}

export function quoteAtPrice(
  priceCents: number,
  costBasisCents: number,
  marketplaceFeeRate = DEFAULT_MARKETPLACE_FEE_RATE,
  fixedFeeCents = DEFAULT_FIXED_FEE_CENTS,
): PriceQuote {
  const price = Math.max(0, Math.round(priceCents));
  const cost = Math.max(0, Math.round(costBasisCents));
  const estimatedFeeCents =
    price > 0 ? Math.round(price * marketplaceFeeRate) + fixedFeeCents : 0;
  const netProceedsCents = price - estimatedFeeCents;
  const profitCents = netProceedsCents - cost;
  const marginPercent = price > 0 ? profitCents / price : 0;
  const denominator = Math.max(0.01, 1 - marketplaceFeeRate);
  const breakEvenCents = Math.ceil((cost + fixedFeeCents) / denominator);
  return {
    priceCents: price,
    marketplaceFeeRate,
    fixedFeeCents,
    estimatedFeeCents,
    netProceedsCents,
    profitCents,
    marginPercent,
    breakEvenCents,
  };
}

type CalculatePricingArgs = {
  research: MarketResearch;
  conditionGrade: ConditionGrade;
  costBasisCents: number;
  marketplaceFeeRate?: number;
  fixedFeeCents?: number;
  now?: Date;
};

export function calculatePricing({
  research,
  conditionGrade,
  costBasisCents,
  marketplaceFeeRate = DEFAULT_MARKETPLACE_FEE_RATE,
  fixedFeeCents = DEFAULT_FIXED_FEE_CENTS,
  now = new Date(),
}: CalculatePricingArgs): PricingRecommendation {
  const feeRate = marketplaceFeeRate;
  const multiplier = conditionGradeMeta[conditionGrade].multiplier;
  const compCount = research.stats.count;

  if (compCount === 0 || research.stats.medianCents <= 0) {
    const fallback = 1000;
    const quote = quoteAtPrice(fallback, costBasisCents, feeRate, fixedFeeCents);
    return {
      ...quote,
      source: "calculated",
      currency: "USD",
      researchSource: research.source,
      compCount,
      conditionMultiplier: multiplier,
      quickSaleCents: 899,
      recommendedCents: fallback - 1,
      highCents: 1299,
      rationale: [
        "No comparable listings were available, so a placeholder price was used.",
      ],
      calculatedAt: now.toISOString(),
    };
  }

  const adjusted = research.stats.medianCents * multiplier;
  const quickSaleCents = charmPrice(Math.min(adjusted * 0.86, adjusted));
  const recommendedCents = charmPrice(adjusted);
  const highCents = charmPrice(Math.max(adjusted * 1.16, adjusted + 100));
  const quote = quoteAtPrice(recommendedCents, costBasisCents, feeRate, fixedFeeCents);
  const gradeLabel = conditionGradeMeta[conditionGrade].label;
  const compWord = research.compType === "sold" ? "sold comps" : "active listings";
  const sourceWord = research.demo
    ? "demo "
    : research.source === "ebay_browse"
      ? "eBay "
      : "";

  return {
    ...quote,
    source: "calculated",
    currency: "USD",
    researchSource: research.source,
    compCount,
    conditionMultiplier: multiplier,
    quickSaleCents,
    recommendedCents,
    highCents,
    rationale: [
      `Median of ${compCount} ${sourceWord}${compWord}: ${formatCents(research.stats.medianCents)}.`,
      `${gradeLabel} condition multiplier: ${multiplier.toFixed(2)}×.`,
      `Fees estimated at ${(feeRate * 100).toFixed(2)}% + ${formatCents(fixedFeeCents)}.`,
      `Net proceeds after estimated fees and ${formatCents(costBasisCents)} cost basis.`,
    ],
    calculatedAt: now.toISOString(),
  };
}

/** Applies a new condition or cost basis to existing research while preserving source metadata. */
export function repriceFromResearch(
  research: MarketResearch,
  conditionGrade: ConditionGrade,
  costBasisCents: number,
  now = new Date(),
): PricingRecommendation {
  return calculatePricing({ research, conditionGrade, costBasisCents, now });
}

export function researchSourceLabel(source: ResearchSource): string {
  return source === "demo" ? "Demo comps" : "eBay active listings";
}

function formatCents(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
}
