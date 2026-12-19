import type { AiAnalysis } from "@/features/analysis/types";
import type { ConditionGrade } from "@/features/condition/types";
import type { ListingDraft, MarketplacePublication } from "@/features/listings/types";
import type { MarketResearch, PricingRecommendation } from "@/features/research/types";
import type { ShippingRecommendation } from "@/features/shipping/types";

export const inventoryStatuses = [
  "draft",
  "analyzing",
  "ready",
  "demo_listed",
  "listed",
  "sold",
  "archived",
] as const;

export type InventoryStatus = (typeof inventoryStatuses)[number];

export const inventoryStatusMeta: Record<
  InventoryStatus,
  { label: string; tone: "neutral" | "amber" | "green" | "violet" | "blue" | "slate" }
> = {
  draft: { label: "Draft", tone: "neutral" },
  analyzing: { label: "Analyzing", tone: "blue" },
  ready: { label: "Ready to list", tone: "amber" },
  demo_listed: { label: "Demo listed", tone: "violet" },
  listed: { label: "Listed", tone: "green" },
  sold: { label: "Sold", tone: "green" },
  archived: { label: "Archived", tone: "slate" },
};

export type ItemDimensions = {
  lengthIn: number;
  widthIn: number;
  heightIn: number;
};

export type InventoryItem = {
  id: string;
  userId: string;
  sku: string;
  title: string;
  category: string;
  brand: string;
  model: string;
  description: string;
  status: InventoryStatus;
  conditionGrade: ConditionGrade;
  conditionScore: number;
  conditionSummary: string;
  conditionNotes: string;
  defects: string[];
  costBasisCents: number;
  targetPriceCents: number | null;
  listingPriceCents: number | null;
  currency: "USD";
  quantity: number;
  tags: string[];
  location: string;
  acquisitionSource: string;
  acquisitionDate: string | null;
  weightOz: number | null;
  dimensions: ItemDimensions | null;
  fragile: boolean;
  aiAnalysis: AiAnalysis | null;
  research: MarketResearch | null;
  pricing: PricingRecommendation | null;
  shipping: ShippingRecommendation | null;
  listing: ListingDraft | null;
  publication: MarketplacePublication | null;
  createdAt: string;
  updatedAt: string;
};

export type InventoryCreateInput = {
  id?: string;
  userId: string;
  sku?: string;
  title?: string;
  hint?: string;
  category?: string;
  brand?: string;
  model?: string;
  description?: string;
  status?: InventoryStatus;
  conditionGrade?: ConditionGrade;
  conditionScore?: number;
  conditionSummary?: string;
  conditionNotes?: string;
  defects?: string[];
  costBasisCents?: number;
  targetPriceCents?: number | null;
  listingPriceCents?: number | null;
  tags?: string[];
  location?: string;
  acquisitionSource?: string;
  acquisitionDate?: string | null;
  weightOz?: number | null;
  dimensions?: ItemDimensions | null;
  fragile?: boolean;
  aiAnalysis?: AiAnalysis | null;
  research?: MarketResearch | null;
  pricing?: PricingRecommendation | null;
  shipping?: ShippingRecommendation | null;
  listing?: ListingDraft | null;
  publication?: MarketplacePublication | null;
  createdAt?: string;
  updatedAt?: string;
};

export type InventoryUpdate = Partial<
  Omit<InventoryItem, "id" | "userId" | "createdAt" | "sku">
>;

export type InventoryStatusFilter = InventoryStatus | "all";

export interface InventoryRepository {
  list(userId: string): Promise<InventoryItem[]>;
  get(userId: string, id: string): Promise<InventoryItem | null>;
  create(input: InventoryCreateInput): Promise<InventoryItem>;
  update(userId: string, id: string, patch: InventoryUpdate): Promise<InventoryItem>;
  delete(userId: string, id: string): Promise<void>;
  clear(userId: string): Promise<void>;
}
