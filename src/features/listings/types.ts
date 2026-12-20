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

export type MarketplacePublication = {
  marketplace: "ebay";
  mode: "demo" | "live";
  status: "demo_only" | "published" | "failed";
  externalId: string | null;
  listingUrl: string | null;
  publishedAt: string;
  message: string;
  error: string | null;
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
  generate(
    item: import("@/features/inventory/types").InventoryItem,
  ): Promise<ListingDraft>;
}
