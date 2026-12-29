import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSampleItem, SAMPLE_ITEM_IDS, type SampleSeed } from "./helpers/sample-item";
import { AppError, EbaySetupIncompleteError } from "@/lib/errors";
import {
  EbayRateLimitError,
  ebayFetch,
  type EbayResearchConfig,
  type EbayServerConfig,
} from "@/server/ebay/client";
import { EbayMarketplaceAdapter } from "@/server/ebay/marketplace-adapter";
import { EbayBrowseResearchProvider } from "@/server/ebay/research-provider";

const NOW = new Date("2026-12-18T12:00:00.000Z");
let uniqueCounter = 0;
function unique(prefix: string): string {
  uniqueCounter += 1;
  return `${prefix}-${Date.now()}-${uniqueCounter}`;
}

type MockCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
};
type MockResponse = { status: number; body?: unknown; headers?: Record<string, string> };

function stubFetch(handler: (call: MockCall) => MockResponse) {
  const calls: MockCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const body =
      typeof init?.body === "string"
        ? init.body
        : init?.body instanceof URLSearchParams
          ? init.body.toString()
          : null;
    const call: MockCall = { url, method: init?.method ?? "GET", headers, body };
    calls.push(call);
    const mocked = handler(call);
    const responseBody =
      mocked.body === undefined
        ? null
        : typeof mocked.body === "string"
          ? mocked.body
          : JSON.stringify(mocked.body);
    return new Response(responseBody, { status: mocked.status, headers: mocked.headers });
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const cameraSeed: SampleSeed = {
  key: "camera",
  id: SAMPLE_ITEM_IDS.camera,
  slug: "camera",
  hint: "Nikon FG-20 35mm film camera with 50mm lens",
  costBasisCents: 6500,
  status: "ready",
  daysAgo: 1,
};

function makeEbayConfig(
  clientId: string,
  overrides: Partial<EbayServerConfig> = {},
): EbayServerConfig {
  return {
    environment: "sandbox",
    clientId,
    clientSecret: "test-client-secret",
    refreshToken: "test-refresh-token",
    fulfillmentPolicyId: "ful-1",
    freeShippingFulfillmentPolicyId: "free-ship-1",
    paymentPolicyId: "pay-1",
    returnPolicyId: "ret-1",
    merchantLocationKey: "loc-1",
    marketplaceId: "EBAY_US",
    tradingCompatibilityLevel: "1323",
    ...overrides,
  };
}

function makeResearchConfig(
  overrides: Partial<EbayResearchConfig> = {},
): EbayResearchConfig {
  return {
    environment: "sandbox",
    clientId: unique("browse-client"),
    clientSecret: "test-client-secret",
    marketplaceId: "EBAY_US",
    ...overrides,
  };
}

function cameraPublicationRequest(
  shippingStrategy: "buyer_pays" | "free_shipping" = "buyer_pays",
) {
  const item = buildSampleItem(cameraSeed, "local-owner", NOW);
  const listing = {
    ...item.listing!,
    categoryId: "15230",
    shippingStrategy,
    source: "manual" as const,
  };
  return {
    item,
    listing,
    imageUrls: [
      "https://signed.example/photo-1.jpg",
      "https://signed.example/photo-2.jpg",
    ],
  };
}

function installSellMock(
  options: {
    existingOffers?: unknown[];
    createOfferError?: MockResponse;
    lookupError?: MockResponse;
  } = {},
) {
  return stubFetch((call) => {
    if (call.url.includes("/identity/v1/oauth2/token")) {
      return {
        status: 200,
        body: { access_token: "user-token-abc", expires_in: 7200 },
      };
    }
    if (
      call.method === "PUT" &&
      call.url.includes("/sell/inventory/v1/inventory_item/")
    ) {
      return { status: 204 };
    }
    if (call.method === "GET" && call.url.includes("/sell/inventory/v1/offer?")) {
      if (options.lookupError) return options.lookupError;
      return { status: 200, body: { offers: options.existingOffers ?? [] } };
    }
    if (call.method === "POST" && call.url.endsWith("/sell/inventory/v1/offer")) {
      if (options.createOfferError) return options.createOfferError;
      return { status: 201, body: { offerId: "offer-123" } };
    }
    if (call.method === "POST" && call.url.includes("/publish")) {
      return { status: 200, body: { listingId: "listing-456" } };
    }
    throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
  });
}

describe("eBay Browse research adapter", () => {
  it("requests an app token, searches active listings, filters USD, and computes stats", async () => {
    const clientId = unique("browse-client");
    const { calls } = stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        expect(call.headers.authorization).toBe(
          `Basic ${Buffer.from(`${clientId}:test-client-secret`).toString("base64")}`,
        );
        return { status: 200, body: { access_token: "app-token-xyz", expires_in: 7200 } };
      }
      if (call.url.includes("/buy/browse/v1/item_summary/search")) {
        return {
          status: 200,
          body: {
            itemSummaries: [
              {
                itemId: "1",
                title: "Nikon FG-20 Camera A",
                price: { value: "145.00", currency: "USD" },
                condition: "USED_GOOD",
              },
              {
                itemId: "2",
                title: "Nikon FG-20 Camera B",
                price: { value: "189.50", currency: "USD" },
              },
              {
                itemId: "3",
                title: "Euro listing",
                price: { value: "120", currency: "EUR" },
              },
            ],
          },
        };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });

    const provider = new EbayBrowseResearchProvider(makeResearchConfig({ clientId }));
    const research = await provider.research({
      query: "Nikon FG-20 35mm film camera",
      category: "Cameras & Photo > Film Cameras",
      conditionGrade: "good",
    });
    expect(research).toMatchObject({
      source: "ebay_browse",
      compType: "active",
      stats: { count: 2, medianCents: 16750 },
    });
    expect(research.comps.every((comp) => comp.kind === "active")).toBe(true);
    expect(research.disclaimer).toContain("asking prices, not sold prices");
    expect(calls).toHaveLength(2);
    const search = calls[1]!;
    expect(search.headers.authorization).toBe("Bearer app-token-xyz");
    const searchUrl = new URL(search.url);
    expect(searchUrl.pathname).toBe("/buy/browse/v1/item_summary/search");
    expect(searchUrl.searchParams.get("q")).toBe("Nikon FG-20 35mm film camera");
    expect(searchUrl.searchParams.get("filter")).toBe("buyingOptions:{FIXED_PRICE}");
  });

  it("explains missing credentials and scope failures clearly", async () => {
    const { fn } = stubFetch(() => ({ status: 403, body: {} }));
    const unconfigured = new EbayBrowseResearchProvider(
      makeResearchConfig({ clientId: null, clientSecret: null }),
    );
    await expect(
      unconfigured.research({ query: "camera", category: "", conditionGrade: "good" }),
    ).rejects.toMatchObject({ status: 503 });
    expect(fn).not.toHaveBeenCalled();

    stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return { status: 200, body: { access_token: "denied-token", expires_in: 7200 } };
      }
      return { status: 403, body: {} };
    });
    await expect(
      new EbayBrowseResearchProvider(makeResearchConfig()).research({
        query: "camera",
        category: "",
        conditionGrade: "good",
      }),
    ).rejects.toThrow("rejected the research credentials");
  });
});

describe("eBay Sell publishing adapter", () => {
  it("creates inventory item, offer, and publishes with expected eBay payloads", async () => {
    const clientId = unique("sell-client");
    const { calls } = installSellMock();
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    expect(adapter.configured).toBe(true);
    const request = cameraPublicationRequest();
    const publication = await adapter.publish(request);

    expect(publication).toMatchObject({
      marketplace: "ebay",
      status: "published",
      externalId: "listing-456",
      listingUrl: "https://sandbox.ebay.com/itm/listing-456",
      error: null,
    });
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /identity/v1/oauth2/token",
      "GET /sell/inventory/v1/offer",
      `PUT /sell/inventory/v1/inventory_item/${request.item.sku}`,
      "POST /sell/inventory/v1/offer",
      "POST /sell/inventory/v1/offer/offer-123/publish",
    ]);
    const inventoryBody = JSON.parse(calls[2]!.body!);
    expect(inventoryBody).toMatchObject({
      condition: "USED_GOOD",
      availability: { shipToLocationAvailability: { quantity: 1 } },
      product: { title: request.listing.title, imageUrls: request.imageUrls },
    });
    expect(inventoryBody.product.aspects.Brand).toEqual(["Nikon"]);
    expect(JSON.parse(calls[3]!.body!)).toMatchObject({
      sku: request.item.sku,
      categoryId: "15230",
      merchantLocationKey: "loc-1",
      listingPolicies: {
        fulfillmentPolicyId: "ful-1",
        paymentPolicyId: "pay-1",
        returnPolicyId: "ret-1",
      },
      pricingSummary: { price: { value: "185.99", currency: "USD" } },
    });
    expect(calls[4]!.headers.authorization).toBe("Bearer user-token-abc");
  });

  it("updates an existing unpublished offer and recovers an existing published offer", async () => {
    stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return {
          status: 200,
          body: { access_token: "user-token-existing", expires_in: 7200 },
        };
      }
      if (call.method === "PUT" && call.url.includes("/inventory_item/")) {
        return { status: 204 };
      }
      if (call.method === "GET" && call.url.includes("/offer?")) {
        return {
          status: 200,
          body: { offers: [{ offerId: "offer-old", status: "UNPUBLISHED" }] },
        };
      }
      if (call.method === "PUT" && call.url.endsWith("/offer/offer-old")) {
        return { status: 204 };
      }
      if (call.method === "POST" && call.url.endsWith("/offer/offer-old/publish")) {
        return { status: 200, body: { listingId: "listing-999" } };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });
    const updated = await new EbayMarketplaceAdapter(
      makeEbayConfig(unique("sell")),
    ).publish(cameraPublicationRequest());
    expect(updated.externalId).toBe("listing-999");

    const { calls } = installSellMock({
      existingOffers: [
        { offerId: "offer-draft", status: "UNPUBLISHED" },
        {
          offerId: "offer-live",
          status: "PUBLISHED",
          listing: { listingId: "555" },
          listingPolicies: {
            fulfillmentPolicyId: "existing-ful",
            returnPolicyId: "existing-ret",
          },
        },
      ],
    });
    const recovered = await new EbayMarketplaceAdapter(
      makeEbayConfig(unique("sell")),
    ).publish(cameraPublicationRequest());
    expect(recovered).toMatchObject({
      status: "published",
      externalId: "555",
      listingUrl: "https://sandbox.ebay.com/itm/555",
    });
    expect(recovered.message).toContain("Recovered existing eBay sandbox listing 555");
    expect(calls).toHaveLength(2);
  });

  it("refuses a recorded live publication and incomplete published offers without mutating eBay", async () => {
    const published = cameraPublicationRequest();
    const { calls } = installSellMock({
      existingOffers: [
        { offerId: "offer-live", status: "PUBLISHED", listing: { listingId: "555" } },
      ],
    });
    await expect(
      new EbayMarketplaceAdapter(makeEbayConfig(unique("sell"))).publish({
        ...published,
        item: {
          ...published.item,
          publication: {
            marketplace: "ebay",
            status: "published",
            externalId: "555",
            listingUrl: "https://sandbox.ebay.com/itm/555",
            publishedAt: NOW.toISOString(),
            message: "Published",
            error: null,
          },
        },
      }),
    ).rejects.toMatchObject({ code: "EBAY_ALREADY_PUBLISHED", status: 409 });
    expect(calls).toHaveLength(2);

    stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return { status: 200, body: { access_token: "user-token", expires_in: 7200 } };
      }
      return {
        status: 200,
        body: { offers: [{ offerId: "offer-live", status: "PUBLISHED" }] },
      };
    });
    await expect(
      new EbayMarketplaceAdapter(makeEbayConfig(unique("sell"))).publish(
        cameraPublicationRequest(),
      ),
    ).rejects.toMatchObject({ code: "EBAY_PUBLISHED_OFFER_INCOMPLETE", status: 409 });
  });

  it("validates category, photos, setup, and free-shipping policy before calling eBay", async () => {
    const { fn } = stubFetch(() => ({ status: 500 }));
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(unique("sell")));
    const noCategory = cameraPublicationRequest();
    noCategory.listing.categoryId = "";
    await expect(adapter.publish(noCategory)).rejects.toMatchObject({
      code: "EBAY_CATEGORY_REQUIRED",
      status: 400,
    });
    const noImages = cameraPublicationRequest();
    noImages.imageUrls = [];
    await expect(adapter.publish(noImages)).rejects.toMatchObject({
      code: "EBAY_PHOTOS_REQUIRED",
      status: 400,
    });
    const unconfigured = new EbayMarketplaceAdapter(
      makeEbayConfig(unique("sell"), { paymentPolicyId: null }),
    );
    expect(unconfigured.configured).toBe(false);
    await expect(unconfigured.publish(cameraPublicationRequest())).rejects.toBeInstanceOf(
      EbaySetupIncompleteError,
    );
    const noFreeShipping = new EbayMarketplaceAdapter(
      makeEbayConfig(unique("sell"), { freeShippingFulfillmentPolicyId: null }),
    );
    await expect(
      noFreeShipping.publish(cameraPublicationRequest("free_shipping")),
    ).rejects.toMatchObject({
      code: "EBAY_FULFILLMENT_POLICY_UNSUPPORTED",
      status: 409,
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it("uses the configured free-shipping fulfillment policy for free_shipping drafts", async () => {
    const { calls } = installSellMock();
    const adapter = new EbayMarketplaceAdapter(
      makeEbayConfig(unique("sell"), { freeShippingFulfillmentPolicyId: "free-ship-9" }),
    );
    await adapter.publish(cameraPublicationRequest("free_shipping"));
    const createOffer = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/sell/inventory/v1/offer"),
    )!;
    expect(JSON.parse(createOffer.body!).listingPolicies.fulfillmentPolicyId).toBe(
      "free-ship-9",
    );
  });

  it("stops on lookup failure, surfaces redacted errors, and preserves 429 Retry-After", async () => {
    const { calls, fn } = installSellMock({
      lookupError: {
        status: 500,
        body: { errors: [{ message: "Offer lookup unavailable" }] },
      },
    });
    await expect(
      new EbayMarketplaceAdapter(makeEbayConfig(unique("sell"))).publish(
        cameraPublicationRequest(),
      ),
    ).rejects.toThrow("eBay offer lookup failed (500)");
    expect(calls).toHaveLength(2);
    expect(fn).toHaveBeenCalledTimes(2);

    stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return { status: 200, body: { access_token: "user-token", expires_in: 7200 } };
      }
      return {
        status: 400,
        body: {
          errors: [
            {
              message:
                "Buyer jane@example.com used Bearer secret-token with test-refresh-token",
            },
          ],
        },
      };
    });
    const error = await new EbayMarketplaceAdapter(makeEbayConfig(unique("sell")))
      .publish(cameraPublicationRequest())
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect((error as Error).message).toContain("[email redacted]");
    expect((error as Error).message).not.toContain("jane@example.com");
    expect((error as Error).message).not.toContain("test-refresh-token");

    stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return {
          status: 200,
          body: { access_token: "user-token", expires_in: 7200 },
        };
      }
      return {
        status: 429,
        headers: { "Retry-After": "42" },
        body: { errors: [{ message: "Too many requests" }] },
      };
    });
    const rateLimited = new EbayMarketplaceAdapter(
      makeEbayConfig(unique("sell")),
    ).publish(cameraPublicationRequest());
    await expect(rateLimited).rejects.toBeInstanceOf(EbayRateLimitError);
    await expect(rateLimited).rejects.toMatchObject({ retryAfter: "42" });
  });
});

describe("eBay OAuth client resilience", () => {
  it("invalidates a stale cached token and retries once on 401", async () => {
    const clientId = unique("oauth-401");
    let tokenRequests = 0;
    const apiAuthorizations: string[] = [];
    stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        tokenRequests += 1;
        return {
          status: 200,
          body: { access_token: `token-${tokenRequests}`, expires_in: 7200 },
        };
      }
      apiAuthorizations.push(call.headers.authorization ?? "");
      return apiAuthorizations.length === 1
        ? { status: 401, body: { errors: [{ message: "Invalid access token" }] } }
        : { status: 200, body: { ok: true } };
    });
    const result = await ebayFetch(makeEbayConfig(clientId), {
      method: "GET",
      path: "/sell/inventory/v1/offer?sku=FK-TEST",
      tokenKind: "user",
    });
    expect(result.status).toBe(200);
    expect(tokenRequests).toBe(2);
    expect(apiAuthorizations).toEqual(["Bearer token-1", "Bearer token-2"]);
  });
});
