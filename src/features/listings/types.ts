import type { ConditionGrade } from "@/features/condition/types";

export const listingStatuses = ["draft", "ready"] as const;
export type ListingStatus = (typeof listingStatuses)[number];
/** `openai` is retained only so drafts saved by older builds still validate. */
export type ListingSource = "demo" | "opencode" | "openrouter" | "openai" | "manual";
export type ShippingStrategy = "buyer_pays" | "free_shipping";

export type ListingSpecific = {
  name: string;
  value: string;
};

export type ListingPackage = {
  type: string;
  label: string;
  lengthIn: number;
  widthIn: number;
  heightIn: number;
  weightOz: number;
};

/**
 * Minimal listing-generation context. It intentionally excludes internal and
 * sensitive inventory fields (condition notes, cost basis, acquisition details,
 * storage location, full research, publication state).
 */
export type ListingGenerationInput = {
  title: string;
  brand: string;
  model: string;
  category: string;
  description: string;
  conditionGrade: ConditionGrade;
  conditionScore: number;
  conditionSummary: string;
  defects: string[];
  tags: string[];
  quantity: number;
  weightOz: number | null;
  dimensions: { lengthIn: number; widthIn: number; heightIn: number } | null;
  fragile: boolean;
  aiAnalysis: {
    attributes: Record<string, string>;
    keywords: string[];
    condition: { positives: string[] };
  } | null;
  listingPriceCents: number | null;
  targetPriceCents: number | null;
  pricing: { recommendedCents: number } | null;
  /** Derived median price so remote requests do not carry the full research payload. */
  researchMedianCents?: number | null;
  /** In-memory demo items only; never sent over the network. */
  research?: { stats: { medianCents: number } } | null;
  shipping: {
    package: {
      type: string;
      label: string;
      lengthIn: number;
      widthIn: number;
      heightIn: number;
      weightOz: number;
      fragile: boolean;
    };
    recommendedServiceId: string;
    recommendedCostCents: number;
    freeShippingSuggested: boolean;
  } | null;
};

export type ListingDraft = {
  source: ListingSource;
  demo: boolean;
  generatedAt: string;
  updatedAt: string;
  title: string;
  description: string;
  categoryPath: string;
  /** Numeric eBay category id. Required before a live eBay publish. */
  categoryId: string;
  conditionGrade: ConditionGrade;
  conditionDescription: string;
  priceCents: number;
  currency: "USD";
  quantity: number;
  itemSpecifics: ListingSpecific[];
  keywords: string[];
  shippingStrategy: ShippingStrategy;
  shippingCostCents: number;
  returns: string;
  package: ListingPackage;
  status: ListingStatus;
  disclaimer: string | null;
};

export type MarketplacePublishClaim = {
  id: string;
  claimedAt: string;
  expiresAt: string;
};

export type MarketplacePublication = {
  marketplace: "ebay";
  mode: "demo" | "live";
  status: "demo_only" | "published" | "failed" | "ended" | "publishing";
  externalId: string | null;
  listingUrl: string | null;
  publishedAt: string;
  message: string;
  error: string | null;
  /** Timestamp when a previous live listing was ended/withdrawn. */
  endedAt?: string | null;
  /** Present only while an atomic server-side publish claim is held. */
  publishClaim?: MarketplacePublishClaim | null;
};

export type ListingReadinessCheck = {
  id: string;
  label: string;
  passed: boolean;
  requiredFor: "draft" | "live";
  hint: string;
};

export interface ListingGenerationProvider {
  readonly id: string;
  readonly label: string;
  readonly demo: boolean;
  generate(item: ListingGenerationInput): Promise<ListingDraft>;
}
