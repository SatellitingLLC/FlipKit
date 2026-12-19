import type { ListingSpecific } from "@/features/listings/types";

export type EbayListingOrigin = "flipkit" | "external";
export type EbayListingFormat = "fixed_price" | "auction" | "unknown";
export type EbayListingManagement = "inventory_api" | "trading_api" | "demo";

export type EbayListingSummary = {
  id: string;
  title: string;
  priceCents: number;
  currency: string;
  quantity: number;
  quantityAvailable: number | null;
  quantitySold: number | null;
  imageUrl: string | null;
  listingUrl: string | null;
  format: EbayListingFormat;
  startTime: string | null;
  endTime: string | null;
  timeLeft: string | null;
  sku: string | null;
  /** `flipkit` listings were created through FlipKit (SKU prefix FK-); everything else is external. */
  origin: EbayListingOrigin;
  management: EbayListingManagement;
  status: "active" | "ended";
  categoryId: string | null;
  categoryName: string | null;
  watchCount: number | null;
};

export type EbayListingDetail = EbayListingSummary & {
  description: string;
  condition: string | null;
  conditionId: number | null;
  conditionDescription: string | null;
  itemSpecifics: ListingSpecific[];
  imageUrls: string[];
  categoryPath: string | null;
  hasVariations: boolean;
};

export type EbayListingPatch = {
  title?: string;
  description?: string;
  priceCents?: number;
  conditionDescription?: string;
  itemSpecifics?: ListingSpecific[];
};

export type EbayListingsResult = {
  listings: EbayListingSummary[];
  total: number;
  source: "demo" | "ebay";
  demo: boolean;
  fetchedAt: string;
  note: string;
};

export type EbayEndResult = {
  listingId: string;
  endedAt: string;
  demo: boolean;
  message: string;
};

export type EbayEditField =
  | "title"
  | "description"
  | "price"
  | "conditionDescription"
  | "itemSpecifics"
  | "keywords";

export type EbayEditChange = {
  field: EbayEditField;
  label: string;
  before: string;
  after: string;
  reason: string;
};

export type EbayDraftPricing = {
  currentCents: number;
  recommendedCents: number;
  quickSaleCents: number;
  highCents: number;
  suggestedPriceCents: number;
  researchSource: "demo" | "ebay_browse";
  compCount: number;
  conditionMultiplier: number;
  rationale: string[];
};

export type EbayDraftSource = "demo" | "opencode" | "openrouter" | "openai" | "manual";

export type EbayListingAiEditDraft = {
  listingId: string;
  generatedAt: string;
  source: EbayDraftSource;
  demo: boolean;
  modelLabel: string;
  current: {
    title: string;
    priceCents: number;
    description: string;
    conditionDescription: string;
    itemSpecifics: ListingSpecific[];
  };
  proposed: {
    title: string;
    priceCents: number;
    description: string;
    conditionDescription: string;
    itemSpecifics: ListingSpecific[];
    keywords: string[];
  };
  changes: EbayEditChange[];
  pricing: EbayDraftPricing | null;
  summary: string;
  warnings: string[];
  disclaimer: string;
};

/** Proposal returned by an AI revision provider before FlipKit adds price math + diff metadata. */
export type ListingRevisionProposal = {
  title: string;
  description: string;
  conditionDescription: string;
  itemSpecifics: ListingSpecific[];
  keywords: string[];
  summary: string;
};

export type ListingRevisionInput = {
  listing: EbayListingDetail;
  pricing: EbayDraftPricing | null;
};

export interface ListingRevisionProvider {
  readonly id: string;
  readonly label: string;
  readonly demo: boolean;
  revise(input: ListingRevisionInput): Promise<ListingRevisionProposal>;
}

export interface EbayInventoryGateway {
  readonly mode: "demo" | "live";
  list(): Promise<EbayListingsResult>;
  get(listingId: string): Promise<EbayListingDetail>;
  revise(listingId: string, patch: EbayListingPatch): Promise<EbayListingDetail>;
  end(listingId: string): Promise<EbayEndResult>;
  aiEdit(listingId: string): Promise<EbayListingAiEditDraft>;
  /** Demo gateway only: restores the simulated seller account to seed state. */
  reset?(): void;
}
