export type PackageType = "poly_mailer" | "padded_envelope" | "box" | "tube";

export type PackageSpec = {
  type: PackageType;
  label: string;
  lengthIn: number;
  widthIn: number;
  heightIn: number;
  weightOz: number;
  fragile: boolean;
};

export type ShippingQuote = {
  id: string;
  carrier: string;
  service: string;
  costCents: number;
  daysMin: number;
  daysMax: number;
  tracking: boolean;
  recommended: boolean;
  note: string | null;
};

export type ShippingRecommendation = {
  source: "estimate";
  currency: "USD";
  package: PackageSpec;
  services: ShippingQuote[];
  recommendedServiceId: string;
  recommendedCostCents: number;
  buyerShippingCents: number;
  freeShippingSuggested: boolean;
  listingPriceCentsUsed: number;
  estimatedNetAtListingPriceCents: number;
  packagingNotes: string[];
  disclaimer: string;
  generatedAt: string;
};

export type ShippingInput = {
  title: string;
  category: string;
  conditionGrade: string;
  listingPriceCents: number | null;
  weightOz: number | null;
  dimensions: { lengthIn: number; widthIn: number; heightIn: number } | null;
  fragile: boolean;
};

export interface ShippingRateProvider {
  readonly id: string;
  readonly label: string;
  readonly demo: boolean;
  recommend(input: ShippingInput): Promise<ShippingRecommendation>;
}
