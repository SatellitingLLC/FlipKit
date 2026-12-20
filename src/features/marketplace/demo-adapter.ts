import type { ListingDraft, MarketplacePublication } from "@/features/listings/types";
import type { MarketplaceAdapter, MarketplacePublishRequest } from "./types";

/**
 * Demo sandbox adapter. It never contacts eBay. The returned publication is
 * explicitly marked `demo_only` so the UI can keep the distinction obvious.
 */
export class DemoMarketplaceAdapter implements MarketplaceAdapter {
  readonly id = "demo" as const;
  readonly label = "Demo marketplace";
  readonly mode = "demo" as const;
  readonly configured = true;

  async publish(request: MarketplacePublishRequest): Promise<MarketplacePublication> {
    const now = new Date();
    const externalId = `DEMO-${request.item.sku.replace(/^FK-/, "")}-${now.getTime().toString(36).toUpperCase()}`;
    return {
      marketplace: "ebay",
      mode: "demo",
      status: "demo_only",
      externalId,
      listingUrl: null,
      publishedAt: now.toISOString(),
      message:
        "Demo only — nothing was sent to eBay and no fees were incurred. This simulates publishing so you can verify the full workflow in demo mode.",
      error: null,
    };
  }
}

export function demoPublicationFromListing(
  itemSku: string,
  listing: ListingDraft,
  now = new Date(),
): MarketplacePublication {
  const externalId = `DEMO-${itemSku.replace(/^FK-/, "")}-${now.getTime().toString(36).toUpperCase()}`;
  return {
    marketplace: "ebay",
    mode: "demo",
    status: "demo_only",
    externalId,
    listingUrl: null,
    publishedAt: now.toISOString(),
    message: `Demo only — "${listing.title}" was not sent to eBay. No fees were incurred.`,
    error: null,
  };
}

export const demoMarketplaceAdapter = new DemoMarketplaceAdapter();
