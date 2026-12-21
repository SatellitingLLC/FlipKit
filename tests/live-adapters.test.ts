import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSampleItem, SAMPLE_ITEM_IDS, type SampleSeed } from "./helpers/sample-item";
import { AppError, ProviderRequestError } from "@/lib/errors";
import {
  EbayRateLimitError,
  ebayFetch,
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
    researchConfigured: true,
    listingManagementConfigured: true,
    publishConfigured: true,
    ...overrides,
  };
}

describe("eBay Browse research adapter (mocked HTTP, no live credentials)", () => {
  it("requests an app token, searches active listings, filters to USD, and computes stats", async () => {
    const clientId = unique("browse-client");
    const { calls } = stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        expect(call.headers.authorization).toBe(
          `Basic ${Buffer.from(`${clientId}:test-client-secret`).toString("base64")}`,
        );
        expect(call.body).toContain("grant_type=client_credentials");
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
                itemWebUrl: "https://www.ebay.com/itm/1",
                itemCreationDate: "2026-12-01T00:00:00.000Z",
              },
              {
                itemId: "2",
                title: "Nikon FG-20 Camera B",
                price: { value: "189.50", currency: "USD" },
                condition: "USED_GOOD",
                itemWebUrl: "https://www.ebay.com/itm/2",
              },
              {
                itemId: "3",
                title: "Nikon FG-20 Camera C",
                price: { value: "100", currency: "USD" },
              },
              {
                itemId: "4",
                title: "Euro listing",
                price: { value: "120", currency: "EUR" },
              },
              {
                itemId: "5",
                title: "Bad price",
                price: { value: "nope", currency: "USD" },
              },
            ],
          },
        };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });

    const provider = new EbayBrowseResearchProvider(makeEbayConfig(clientId));
    expect(provider).not.toHaveProperty("demo");
    const research = await provider.research({
      query: "Nikon FG-20 35mm film camera",
      category: "Cameras & Photo > Film Cameras",
      conditionGrade: "good",
    });

    expect(research.source).toBe("ebay_browse");
    expect(research).not.toHaveProperty("demo");
    expect(research.compType).toBe("active");
    expect(research.comps).toHaveLength(3);
    expect(
      research.comps.every((comp) => comp.kind === "active" && comp.currency === "USD"),
    ).toBe(true);
    expect(research.stats.count).toBe(3);
    expect(research.stats.medianCents).toBe(14500);
    expect(research.stats.averageDaysToSell).toBeNull();
    expect(research.stats.sellThroughRate).toBeNull();
    expect(research.disclaimer).toContain("asking prices, not sold prices");

    expect(calls).toHaveLength(2);
    const search = calls[1]!;
    expect(search.method).toBe("GET");
    expect(search.headers.authorization).toBe("Bearer app-token-xyz");
    expect(search.headers["x-ebay-c-marketplace-id"]).toBe("EBAY_US");
    const searchUrl = new URL(search.url);
    expect(searchUrl.pathname).toBe("/buy/browse/v1/item_summary/search");
    expect(searchUrl.searchParams.get("q")).toBe("Nikon FG-20 35mm film camera");
    expect(searchUrl.searchParams.get("limit")).toBe("20");
    expect(searchUrl.searchParams.get("filter")).toBe("buyingOptions:{FIXED_PRICE}");
  });

  it("explains missing credentials and scope failures clearly", async () => {
    const { fn } = stubFetch(() => ({ status: 403, body: {} }));
    const unconfigured = new EbayBrowseResearchProvider(
      makeEbayConfig(unique("unconfigured"), {
        clientId: null,
        clientSecret: null,
        researchConfigured: false,
      }),
    );
    await expect(
      unconfigured.research({ query: "camera", category: "", conditionGrade: "good" }),
    ).rejects.toMatchObject({ status: 503 });
    expect(fn).not.toHaveBeenCalled();

    const deniedClient = unique("denied-client");
    stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return { status: 200, body: { access_token: "denied-token", expires_in: 7200 } };
      }
      return { status: 403, body: {} };
    });
    const provider = new EbayBrowseResearchProvider(makeEbayConfig(deniedClient));
    await expect(
      provider.research({ query: "camera", category: "", conditionGrade: "good" }),
    ).rejects.toThrow("rejected the research credentials");
  });
});

describe("eBay Sell publishing adapter (mocked HTTP, no live credentials)", () => {
  function cameraPublicationRequest(
    shippingStrategy: "buyer_pays" | "free_shipping" = "buyer_pays",
  ) {
    const item = buildSampleItem(cameraSeed, "local-owner", NOW);
    const listing = {
      ...item.listing!,
      categoryId: "15230",
      shippingStrategy,
      source: "manual" as const,
      demo: false,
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
    clientId: string,
    options: { existingOffers?: unknown[]; createOfferError?: MockResponse } = {},
  ) {
    return stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        expect(call.body).toContain("grant_type=refresh_token");
        expect(call.body).toContain("refresh_token=test-refresh-token");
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

  it("creates inventory item, offer, and publishes with the expected eBay payloads", async () => {
    const clientId = unique("sell-client");
    const { calls } = installSellMock(clientId);
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    expect(adapter.configured).toBe(true);
    expect(adapter.mode).toBe("live");

    const request = cameraPublicationRequest();
    const publication = await adapter.publish(request);

    expect(publication).toMatchObject({
      marketplace: "ebay",
      mode: "live",
      status: "published",
      externalId: "listing-456",
      listingUrl: "https://sandbox.ebay.com/itm/listing-456",
      error: null,
    });
    expect(publication.message).toContain("sandbox");
    expect(publication.message).toContain("listing-456");
    expect(publication.message).toContain("fulfillment policy ful-1");
    expect(publication.message).toContain("return policy ret-1");

    expect(calls).toHaveLength(5);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /identity/v1/oauth2/token",
      "GET /sell/inventory/v1/offer",
      `PUT /sell/inventory/v1/inventory_item/${request.item.sku}`,
      "POST /sell/inventory/v1/offer",
      "POST /sell/inventory/v1/offer/offer-123/publish",
    ]);
    expect(calls[0]?.url).toBe("https://api.sandbox.ebay.com/identity/v1/oauth2/token");
    expect(calls[0]?.headers.authorization?.startsWith("Basic ")).toBe(true);

    const offerLookup = calls[1]!;
    expect(offerLookup.method).toBe("GET");
    expect(offerLookup.url).toContain(`sku=${request.item.sku}`);
    expect(offerLookup.url).toContain("marketplace_id=EBAY_US");
    expect(offerLookup.url).toContain("format=FIXED_PRICE");

    const inventoryCall = calls[2]!;
    expect(inventoryCall.method).toBe("PUT");
    expect(inventoryCall.url).toBe(
      `https://api.sandbox.ebay.com/sell/inventory/v1/inventory_item/${request.item.sku}`,
    );
    expect(inventoryCall.headers.authorization).toBe("Bearer user-token-abc");
    expect(inventoryCall.headers["content-language"]).toBe("en-US");
    expect(inventoryCall.headers["x-ebay-c-marketplace-id"]).toBe("EBAY_US");
    const inventoryBody = JSON.parse(inventoryCall.body!);
    expect(inventoryBody.condition).toBe("USED_GOOD");
    expect(inventoryBody.conditionDescription).toContain("Good condition");
    expect(inventoryBody.availability.shipToLocationAvailability.quantity).toBe(1);
    expect(inventoryBody.product.title).toBe(request.listing.title);
    expect(inventoryBody.product.imageUrls).toEqual(request.imageUrls);
    expect(inventoryBody.product.aspects.Brand).toEqual(["Nikon"]);
    expect(inventoryBody.product.description).toMatch(/^<div/);
    expect(inventoryBody.product.description).toContain("<p>");

    const createOffer = calls[3]!;
    expect(createOffer.method).toBe("POST");
    expect(createOffer.url).toBe("https://api.sandbox.ebay.com/sell/inventory/v1/offer");
    const offerBody = JSON.parse(createOffer.body!);
    expect(offerBody).toMatchObject({
      sku: request.item.sku,
      marketplaceId: "EBAY_US",
      format: "FIXED_PRICE",
      availableQuantity: 1,
      categoryId: "15230",
      merchantLocationKey: "loc-1",
      includeCatalogProductDetails: false,
      listingPolicies: {
        fulfillmentPolicyId: "ful-1",
        paymentPolicyId: "pay-1",
        returnPolicyId: "ret-1",
      },
      pricingSummary: { price: { value: "185.99", currency: "USD" } },
    });
    expect(offerBody.listingDescription).toContain("<p>");

    const publishCall = calls[4]!;
    expect(publishCall.method).toBe("POST");
    expect(publishCall.url).toBe(
      "https://api.sandbox.ebay.com/sell/inventory/v1/offer/offer-123/publish",
    );
    expect(publishCall.headers.authorization).toBe("Bearer user-token-abc");
  });

  it("updates an existing unpublished offer instead of creating a duplicate", async () => {
    const clientId = unique("sell-existing");
    const { calls } = stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return {
          status: 200,
          body: { access_token: "user-token-existing", expires_in: 7200 },
        };
      }
      if (call.method === "PUT" && call.url.includes("/inventory_item/"))
        return { status: 204 };
      if (call.method === "GET" && call.url.includes("/offer?")) {
        return {
          status: 200,
          body: { offers: [{ offerId: "offer-old", status: "UNPUBLISHED" }] },
        };
      }
      if (call.method === "PUT" && call.url.endsWith("/offer/offer-old"))
        return { status: 204 };
      if (call.method === "POST" && call.url.endsWith("/offer/offer-old/publish")) {
        return { status: 200, body: { listingId: "listing-999" } };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    const publication = await adapter.publish(cameraPublicationRequest());
    expect(publication.externalId).toBe("listing-999");
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /identity/v1/oauth2/token",
      "GET /sell/inventory/v1/offer",
      `PUT /sell/inventory/v1/inventory_item/${cameraPublicationRequest().item.sku}`,
      "PUT /sell/inventory/v1/offer/offer-old",
      "POST /sell/inventory/v1/offer/offer-old/publish",
    ]);
  });

  it("recovers an existing published offer when a previous attempt was interrupted", async () => {
    const clientId = unique("sell-reconcile");
    const { calls } = installSellMock(clientId, {
      existingOffers: [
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
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    const publication = await adapter.publish(cameraPublicationRequest());
    expect(publication).toMatchObject({
      marketplace: "ebay",
      mode: "live",
      status: "published",
      externalId: "555",
      listingUrl: "https://sandbox.ebay.com/itm/555",
      error: null,
    });
    expect(publication.message).toContain("Recovered existing eBay sandbox listing 555");
    expect(publication.message).toContain("fulfillment policy existing-ful");
    expect(publication.message).toContain("return policy existing-ret");
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /identity/v1/oauth2/token",
      "GET /sell/inventory/v1/offer",
    ]);
  });

  it("recovers the published offer when an unpublished offer appears first in the lookup", async () => {
    const clientId = unique("sell-reconcile-order");
    const { calls } = installSellMock(clientId, {
      existingOffers: [
        { offerId: "offer-draft", status: "UNPUBLISHED" },
        { offerId: "offer-live", status: "PUBLISHED", listing: { listingId: "555" } },
      ],
    });
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    const publication = await adapter.publish(cameraPublicationRequest());
    expect(publication).toMatchObject({
      mode: "live",
      status: "published",
      externalId: "555",
      error: null,
    });
    expect(publication.message).toContain("fulfillment policy ful-1");
    expect(publication.message).toContain("return policy ret-1");
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /identity/v1/oauth2/token",
      "GET /sell/inventory/v1/offer",
    ]);
  });

  it("refuses a recorded live publication with 409 without mutating eBay inventory or offers", async () => {
    const clientId = unique("sell-published");
    const { fn, calls } = installSellMock(clientId, {
      existingOffers: [
        { offerId: "offer-live", status: "PUBLISHED", listing: { listingId: "555" } },
      ],
    });
    const request = cameraPublicationRequest();
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    await expect(
      adapter.publish({
        ...request,
        item: {
          ...request.item,
          publication: {
            marketplace: "ebay",
            mode: "live",
            status: "published",
            externalId: "555",
            listingUrl: "https://sandbox.ebay.com/itm/555",
            publishedAt: NOW.toISOString(),
            message: "Published",
            error: null,
          },
        },
      }),
    ).rejects.toMatchObject({
      code: "EBAY_ALREADY_PUBLISHED",
      status: 409,
      message: expect.stringContaining("listing 555"),
    });
    expect(fn).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /identity/v1/oauth2/token",
      "GET /sell/inventory/v1/offer",
    ]);
  });

  it("refuses a recorded live publication even when no published offer is returned", async () => {
    const clientId = unique("sell-published-no-offer");
    const { calls } = installSellMock(clientId, { existingOffers: [] });
    const request = cameraPublicationRequest();
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    await expect(
      adapter.publish({
        ...request,
        item: {
          ...request.item,
          publication: {
            marketplace: "ebay",
            mode: "live",
            status: "published",
            externalId: "555",
            listingUrl: "https://sandbox.ebay.com/itm/555",
            publishedAt: NOW.toISOString(),
            message: "Published",
            error: null,
          },
        },
      }),
    ).rejects.toMatchObject({
      code: "EBAY_ALREADY_PUBLISHED",
      status: 409,
      message: expect.stringContaining("listing 555"),
    });
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /identity/v1/oauth2/token",
      "GET /sell/inventory/v1/offer",
    ]);
  });

  it("reports an incomplete published offer instead of republishing", async () => {
    const clientId = unique("sell-published-incomplete");
    const { calls } = installSellMock(clientId, {
      existingOffers: [{ offerId: "offer-live", status: "PUBLISHED" }],
    });
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    await expect(adapter.publish(cameraPublicationRequest())).rejects.toMatchObject({
      code: "EBAY_PUBLISHED_OFFER_INCOMPLETE",
      status: 409,
    });
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /identity/v1/oauth2/token",
      "GET /sell/inventory/v1/offer",
    ]);
  });

  it("validates category ID, photos, and configuration before calling eBay", async () => {
    const clientId = unique("sell-validations");
    const { fn } = stubFetch(() => ({ status: 500 }));
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));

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
    expect(fn).not.toHaveBeenCalled();

    const unconfigured = new EbayMarketplaceAdapter(
      makeEbayConfig(clientId, { publishConfigured: false, refreshToken: null }),
    );
    expect(unconfigured.configured).toBe(false);
    await expect(unconfigured.publish(cameraPublicationRequest())).rejects.toBeInstanceOf(
      ProviderRequestError,
    );
  });

  it("uses the configured free-shipping fulfillment policy for free_shipping drafts", async () => {
    const clientId = unique("sell-free-shipping");
    const { calls } = installSellMock(clientId);
    const adapter = new EbayMarketplaceAdapter(
      makeEbayConfig(clientId, { freeShippingFulfillmentPolicyId: "free-ship-9" }),
    );
    const publication = await adapter.publish(cameraPublicationRequest("free_shipping"));
    expect(publication.externalId).toBe("listing-456");
    expect(publication.message).toContain("fulfillment policy free-ship-9");
    expect(publication.message).toContain("return policy ret-1");

    const createOffer = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/sell/inventory/v1/offer"),
    );
    expect(createOffer).toBeDefined();
    const offerBody = JSON.parse(createOffer!.body!);
    expect(offerBody.listingPolicies).toEqual({
      fulfillmentPolicyId: "free-ship-9",
      paymentPolicyId: "pay-1",
      returnPolicyId: "ret-1",
    });
  });

  it("rejects free_shipping drafts without a free-shipping fulfillment policy before any eBay request", async () => {
    const clientId = unique("sell-free-shipping-missing");
    const { fn } = stubFetch(() => ({ status: 500 }));
    const adapter = new EbayMarketplaceAdapter(
      makeEbayConfig(clientId, { freeShippingFulfillmentPolicyId: null }),
    );
    const failure = adapter.publish(cameraPublicationRequest("free_shipping"));
    await expect(failure).rejects.toMatchObject({
      code: "EBAY_FULFILLMENT_POLICY_UNSUPPORTED",
      status: 409,
      message: expect.stringContaining(
        "EBAY_SANDBOX_FREE_SHIPPING_FULFILLMENT_POLICY_ID",
      ),
    });
    await expect(failure).rejects.toThrow("buyer-pays");
    expect(fn).not.toHaveBeenCalled();
  });

  it("stops when the existing-offer lookup fails before mutating inventory", async () => {
    const clientId = unique("sell-lookup-error");
    const { calls } = stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return {
          status: 200,
          body: { access_token: "user-token-lookup", expires_in: 7200 },
        };
      }
      if (call.method === "PUT" && call.url.includes("/inventory_item/"))
        return { status: 204 };
      if (call.method === "GET" && call.url.includes("/offer?")) {
        return {
          status: 500,
          body: { errors: [{ message: "Offer lookup unavailable" }] },
        };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    await expect(adapter.publish(cameraPublicationRequest())).rejects.toThrow(
      "eBay offer lookup failed (500)",
    );
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /identity/v1/oauth2/token",
      "GET /sell/inventory/v1/offer",
    ]);
    expect(
      calls.some(
        (call) => call.method === "PUT" && call.url.includes("/inventory_item/"),
      ),
    ).toBe(false);
    expect(
      calls.some((call) => call.method === "POST" && call.url.endsWith("/offer")),
    ).toBe(false);
  });

  it("surfaces eBay error messages for failed offer creation", async () => {
    const clientId = unique("sell-error");
    installSellMock(clientId, {
      createOfferError: {
        status: 400,
        body: {
          errors: [
            { message: "Invalid category", longMessage: "Category 99999 is invalid." },
          ],
        },
      },
    });
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    const failure = adapter.publish(cameraPublicationRequest());
    await expect(failure).rejects.toBeInstanceOf(AppError);
    await expect(failure).rejects.toThrow("eBay offer creation failed (400)");
    await expect(failure).rejects.toThrow("Category 99999 is invalid.");
  });

  it("rejects demo-only drafts before any eBay request", async () => {
    const clientId = unique("sell-demo-draft");
    const { fn } = stubFetch(() => ({ status: 500 }));
    const request = cameraPublicationRequest();
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    const failure = adapter.publish({
      ...request,
      listing: { ...request.listing, demo: true, source: "demo" },
    });
    await expect(failure).rejects.toMatchObject({
      code: "EBAY_DEMO_DRAFT_LIVE_PUBLISH",
      status: 400,
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it("ignores offers returned for a different SKU during reconciliation", async () => {
    const clientId = unique("sell-sku-mismatch");
    const { calls } = installSellMock(clientId, {
      existingOffers: [
        {
          offerId: "other-offer",
          sku: "FK-OTHER-SKU",
          status: "PUBLISHED",
          listing: { listingId: "999" },
        },
      ],
    });
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    const publication = await adapter.publish(cameraPublicationRequest());
    expect(publication.externalId).toBe("listing-456");
    expect(calls).toHaveLength(5);
    expect(
      calls.some((call) => call.method === "PUT" && call.url.includes("/offer/")),
    ).toBe(false);
  });

  it("allows intentional republish after a previous publication ended", async () => {
    const clientId = unique("sell-republish-ended");
    const { calls } = installSellMock(clientId);
    const request = cameraPublicationRequest();
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    const publication = await adapter.publish({
      ...request,
      item: {
        ...request.item,
        publication: {
          marketplace: "ebay",
          mode: "live",
          status: "ended",
          externalId: "555",
          listingUrl: "https://sandbox.ebay.com/itm/555",
          publishedAt: NOW.toISOString(),
          message: "Ended",
          error: null,
        },
      },
    });
    expect(publication.externalId).toBe("listing-456");
    expect(calls).toHaveLength(5);
  });

  it("redacts emails, tokens, and configured secrets from upstream offer errors", async () => {
    const clientId = unique("sell-redact");
    stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return {
          status: 200,
          body: { access_token: "user-token-redact", expires_in: 7200 },
        };
      }
      return {
        status: 400,
        body: {
          errors: [
            {
              message:
                "Buyer jane@example.com used Bearer super-secret-token-mark with test-refresh-token",
            },
          ],
        },
      };
    });
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    const error = await adapter
      .publish(cameraPublicationRequest())
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(AppError);
    const message = (error as Error).message;
    expect(message).toContain("[email redacted]");
    expect(message).not.toContain("jane@example.com");
    expect(message).not.toContain("super-secret-token-mark");
    expect(message).not.toContain("test-refresh-token");
  });

  it("preserves 429 status and Retry-After from Inventory API responses", async () => {
    const clientId = unique("sell-429");
    stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        return {
          status: 200,
          body: { access_token: "user-token-429", expires_in: 7200 },
        };
      }
      return {
        status: 429,
        headers: { "Retry-After": "42" },
        body: { errors: [{ message: "Too many requests" }] },
      };
    });
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    const failure = adapter.publish(cameraPublicationRequest());
    await expect(failure).rejects.toBeInstanceOf(EbayRateLimitError);
    await expect(failure).rejects.toMatchObject({
      status: 429,
      retryAfter: "42",
      message: expect.stringContaining("Retry-After: 42"),
    });
  });
});

describe("eBay OAuth client resilience (mocked HTTP, no live credentials)", () => {
  it("invalidates a stale cached token and retries once on 401", async () => {
    const clientId = unique("oauth-401");
    let tokenRequests = 0;
    const apiAuthorizations: string[] = [];
    const { calls } = stubFetch((call) => {
      if (call.url.includes("/identity/v1/oauth2/token")) {
        tokenRequests += 1;
        return {
          status: 200,
          body: { access_token: `token-${tokenRequests}`, expires_in: 7200 },
        };
      }
      apiAuthorizations.push(call.headers.authorization ?? "");
      if (apiAuthorizations.length === 1) {
        return { status: 401, body: { errors: [{ message: "Invalid access token" }] } };
      }
      return { status: 200, body: { ok: true } };
    });

    const result = await ebayFetch(makeEbayConfig(clientId), {
      method: "GET",
      path: "/sell/inventory/v1/offer?sku=FK-TEST",
      tokenKind: "user",
    });
    expect(result.status).toBe(200);
    expect(tokenRequests).toBe(2);
    expect(apiAuthorizations).toEqual(["Bearer token-1", "Bearer token-2"]);
    expect(
      calls.filter((call) => call.url.includes("/identity/v1/oauth2/token")),
    ).toHaveLength(2);
  });
});
