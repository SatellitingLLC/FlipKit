export type ResearchSource = "demo" | "ebay_browse";
export type CompKind = "sold" | "active";

export type MarketComp = {
  id: string;
  title: string;
  priceCents: number;
  currency: "USD";
  condition: string;
  kind: CompKind;
  /** ISO timestamp for sold comps (demo) or listing date when provided by a live source. */
  date: string | null;
  platform: "eBay";
  url: string | null;
  matchScore: number;
};

export type MarketResearchStats = {
  count: number;
  lowCents: number;
  medianCents: number;
  highCents: number;
  averageCents: number;
  averageDaysToSell: number | null;
  sellThroughRate: number | null;
};

export type MarketResearch = {
  source: ResearchSource;
  demo: boolean;
  compType: CompKind;
  query: string;
  currency: "USD";
  generatedAt: string;
  stats: MarketResearchStats;
  comps: MarketComp[];
  disclaimer: string;
};

export type PricingRecommendation = {
  source: "calculated";
  currency: "USD";
  researchSource: ResearchSource;
  compCount: number;
  conditionMultiplier: number;
  quickSaleCents: number;
  recommendedCents: number;
  highCents: number;
  marketplaceFeeRate: number;
  fixedFeeCents: number;
  estimatedFeeCents: number;
  netProceedsCents: number;
  profitCents: number;
  marginPercent: number;
  breakEvenCents: number;
  rationale: string[];
  calculatedAt: string;
};

export type PriceQuote = {
  priceCents: number;
  marketplaceFeeRate: number;
  fixedFeeCents: number;
  estimatedFeeCents: number;
  netProceedsCents: number;
  profitCents: number;
  marginPercent: number;
  breakEvenCents: number;
};

export type ResearchInput = {
  query: string;
  category: string;
  conditionGrade: string;
  hint?: string;
};

export interface MarketResearchProvider {
  readonly id: string;
  readonly label: string;
  readonly demo: boolean;
  research(input: ResearchInput): Promise<MarketResearch>;
}
