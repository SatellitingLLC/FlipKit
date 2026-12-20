import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSampleItem, SAMPLE_ITEM_IDS, type SampleSeed } from "./helpers/sample-item";
import type { MarketplacePublication } from "@/features/listings/types";
import { RemoteMarketplaceAdapter } from "@/features/providers/remote";
import { inventoryItemSchema } from "@/lib/schemas";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const cameraSeed: SampleSeed = {
  key: "camera",
  id: SAMPLE_ITEM_IDS.camera,
  slug: "camera",
  hint: "Nikon FG-20 35mm film camera with 50mm lens",
  costBasisCents: 6500,
  status: "ready",
  daysAgo: 1,
};

const publication: MarketplacePublication = {
  marketplace: "ebay",
  mode: "live",
  status: "published",
  externalId: "1234567890123",
  listingUrl: "https://sandbox.ebay.com/itm/1234567890123",
  publishedAt: NOW.toISOString(),
  message: "Published",
  error: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RemoteMarketplaceAdapter configuration", () => {
  it("reflects runtime marketplace configured/label options", () => {
    expect(new RemoteMarketplaceAdapter().configured).toBe(false);
    expect(new RemoteMarketplaceAdapter().label).toBe("eBay Sell API");
    const configured = new RemoteMarketplaceAdapter({
      configured: true,
      label: "eBay Sell + Trading APIs",
    });
    expect(configured.configured).toBe(true);
    expect(configured.label).toBe("eBay Sell + Trading APIs");
  });
});

describe("RemoteMarketplaceAdapter authoritative publish response", () => {
  it("parses the persisted item alongside the publication", async () => {
    const item = buildSampleItem(cameraSeed, "seller-owner", NOW);
    const updated = {
      ...item,
      status: "listed" as const,
      publication,
      listingPriceCents: item.listing!.priceCents,
    };
    const parsedUpdated = inventoryItemSchema.parse(updated);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({ publication, item: updated, alreadyPublished: true }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const adapter = new RemoteMarketplaceAdapter();
    const result = await adapter.publishWithResult({
      item,
      listing: item.listing!,
      imageUrls: [],
    });
    expect(result).toEqual({
      publication,
      item: parsedUpdated,
      alreadyPublished: true,
    });
    expect(
      await adapter.publish({ item, listing: item.listing!, imageUrls: [] }),
    ).toEqual(publication);

    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe("/api/marketplace/publish");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      itemId: item.id,
      listing: item.listing,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
