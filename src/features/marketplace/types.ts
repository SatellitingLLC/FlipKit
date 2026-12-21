import type { InventoryItem } from "@/features/inventory/types";
import type { ListingDraft, MarketplacePublication } from "@/features/listings/types";

export type MarketplacePublishRequest = {
  item: InventoryItem;
  listing: ListingDraft;
  imageUrls: string[];
};

export interface MarketplaceAdapter {
  readonly id: "ebay";
  readonly label: string;
  readonly mode: "live";
  readonly configured: boolean;
  publish(request: MarketplacePublishRequest): Promise<MarketplacePublication>;
}
