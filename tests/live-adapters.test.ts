import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildSampleItem,
  SAMPLE_ITEM_IDS,
  type SampleSeed,
} from "@/features/demo/sample-inventory";
import { AppError, ProviderRequestError } from "@/lib/errors";
import { OpenAiAnalysisProvider } from "@/server/ai/openai-analysis-provider";
import { OpenAiListingProvider } from "@/server/ai/openai-listing-provider";
import type { EbayServerConfig } from "@/server/ebay/client";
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

function chatResponse(payload: unknown): MockResponse {
  return {
    status: 200,
    body: { choices: [{ message: { content: JSON.stringify(payload) } }] },
  };
}

const openAiConfig = {
  apiKey: "sk-test-openai-secret",
  baseUrl: "https://ai.example.test/v1",
  visionModel: "vision-test-model",
  textModel: "text-test-model",
};

describe("OpenAI adapters (mocked HTTP, no live credentials)", () => {
  it("calls the vision model with a strict JSON schema and maps the analysis response", async () => {
    const { calls } = stubFetch(() =>
      chatResponse({
        title: "Nikon FG-20 35mm Film Camera",
        brand: "Nikon",
        model: "FG-20",
        category: "Cameras & Photo > Film Cameras",
        confidence: 1.4,
        description: "A clean film camera with a 50mm lens.",
        condition: {
          grade: "like_new",
          score: 11,
          confidence: 0.82,
          summary: "Light wear only.",
          defects: ["Minor base scuff"],
          positives: ["Clean glass"],
          recommendations: ["Photograph the lens"],
        },
        attributes: [
          { name: "Brand", value: "Nikon" },
          { name: "Color", value: "Black" },
          { name: "Brand", value: "Duplicate ignored" },
        ],
        keywords: ["nikon fg-20", "film camera"],
        photoNotes: ["Lens is clearly visible"],
      }),
    );
    const provider = new OpenAiAnalysisProvider(openAiConfig);
    const analysis = await provider.analyze({
      hint: "Nikon camera",
      photoCount: 1,
      images: [{ mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,AAAA" }],
    });

    expect(provider.demo).toBe(false);
    expect(analysis).toMatchObject({
      source: "openai",
      demo: false,
      profileId: "openai",
      identification: {
        title: "Nikon FG-20 35mm Film Camera",
        brand: "Nikon",
        model: "FG-20",
        confidence: 1,
      },
      condition: { grade: "like_new", score: 10, confidence: 0.82 },
      attributes: { Brand: "Nikon", Color: "Black" },
    });
    expect(analysis.keywords).toContain("film camera");
    expect(analysis.disclaimer).toContain("Verify identity");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://ai.example.test/v1/chat/completions");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers.authorization).toBe("Bearer sk-test-openai-secret");
    const request = JSON.parse(calls[0]!.body!);
    expect(request.model).toBe("vision-test-model");
    expect(request.response_format).toMatchObject({
      type: "json_schema",
      json_schema: { name: "flipkit_item_analysis", strict: true },
    });
    expect(request.messages[1].content[1]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/jpeg;base64,AAAA", detail: "auto" },
    });
  });

  it("requires an image for live vision analysis and never calls the network without one", async () => {
    const { fn } = stubFetch(() => chatResponse({}));
    const provider = new OpenAiAnalysisProvider(openAiConfig);
    await expect(
      provider.analyze({ hint: "camera", photoCount: 0, images: [] }),
    ).rejects.toThrow("at least one attached photo");
    expect(fn).not.toHaveBeenCalled();
  });

  it("maps auth failures to a safe error without echoing the API key", async () => {
    stubFetch(() => ({
      status: 401,
      body: { error: { message: "Incorrect API key provided: sk-test-openai-secret" } },
    }));
    const provider = new OpenAiAnalysisProvider(openAiConfig);
    const failure = provider.analyze({
      hint: "camera",
      photoCount: 1,
      images: [{ mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,AAAA" }],
    });
    await expect(failure).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(failure).rejects.toThrow("rejected the configured credentials");
    await expect(failure).rejects.not.toThrow("sk-test-openai-secret");
  });

  it("rejects malformed or schema-invalid responses", async () => {
    stubFetch(() => chatResponse({ title: "", brand: 12 }));
    const provider = new OpenAiAnalysisProvider(openAiConfig);
    await expect(
      provider.analyze({
        hint: "camera",
        photoCount: 1,
        images: [{ mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,AAAA" }],
      }),
    ).rejects.toThrow("did not match the expected format");

    stubFetch(() => ({
      status: 200,
      body: { choices: [{ message: { content: "not json" } }] },
    }));
    await expect(
      provider.analyze({
        hint: "camera",
        photoCount: 1,
        images: [{ mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,AAAA" }],
      }),
    ).rejects.toThrow("malformed JSON");
  });

  it("generates a validated listing draft using the text model and item pricing", async () => {
    const item = buildSampleItem(cameraSeed, "local-owner", NOW);
    const { calls } = stubFetch(() =>
      chatResponse({
        title: `Nikon FG-20 ${"very long descriptive phrase ".repeat(5)}`,
        description: `${"A well-written listing paragraph with condition and shipping details. ".repeat(4)}`,
        categoryPath: "Cameras & Photo > Film Cameras",
        categoryId: "15230",
        conditionDescription: "Good condition with light wear.",
        itemSpecifics: [
          { name: "Brand", value: "Nikon" },
          { name: "Model", value: "FG-20" },
        ],
        keywords: ["nikon fg-20", "film camera"],
        shippingStrategy: "free_shipping",
        returns: "30-day returns.",
      }),
    );
    const provider = new OpenAiListingProvider(openAiConfig);
    const listing = await provider.generate(item);

    expect(provider.demo).toBe(false);
    expect(listing.source).toBe("openai");
    expect(listing.demo).toBe(false);
    expect(listing.title.length).toBeLessThanOrEqual(80);
    expect(listing.categoryId).toBe("15230");
    expect(listing.priceCents).toBe(item.listingPriceCents);
    expect(listing.shippingCostCents).toBe(item.shipping?.recommendedCostCents);
    expect(listing.itemSpecifics).toEqual([
      { name: "Brand", value: "Nikon" },
      { name: "Model", value: "FG-20" },
    ]);
    expect(listing.status).toBe("ready");
    expect(listing.disclaimer).toContain("Draft written by AI");

    expect(calls).toHaveLength(1);
    const request = JSON.parse(calls[0]!.body!);
    expect(request.model).toBe("text-test-model");
    expect(request.response_format.json_schema.name).toBe("flipkit_listing_draft");
    expect(request.messages[1].content).toContain("Nikon FG-20");
  });

  it("drops non-numeric category IDs returned by the model", async () => {
    const item = buildSampleItem(cameraSeed, "local-owner", NOW);
    stubFetch(() =>
      chatResponse({
        title: "Nikon FG-20 Film Camera",
        description: "A detailed listing description. ".repeat(6),
        categoryPath: "Cameras",
        categoryId: "cameras-not-a-number",
        conditionDescription: "Good.",
        itemSpecifics: [],
        keywords: [],
        shippingStrategy: "buyer_pays",
        returns: "No returns.",
      }),
    );
    const listing = await new OpenAiListingProvider(openAiConfig).generate(item);
    expect(listing.categoryId).toBe("");
  });
});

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
    paymentPolicyId: "pay-1",
    returnPolicyId: "ret-1",
    merchantLocationKey: "loc-1",
    marketplaceId: "EBAY_US",
    researchConfigured: true,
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
    expect(provider.demo).toBe(false);
    const research = await provider.research({
      query: "Nikon FG-20 35mm film camera",
      category: "Cameras & Photo > Film Cameras",
      conditionGrade: "good",
    });

    expect(research.source).toBe("ebay_browse");
    expect(research.demo).toBe(false);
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
  function cameraPublicationRequest() {
    const item = buildSampleItem(cameraSeed, "local-owner", NOW);
    const listing = { ...item.listing!, categoryId: "15230" };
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

    expect(calls).toHaveLength(5);
    expect(calls[0]?.url).toBe("https://api.sandbox.ebay.com/identity/v1/oauth2/token");
    expect(calls[0]?.headers.authorization?.startsWith("Basic ")).toBe(true);

    const inventoryCall = calls[1]!;
    expect(inventoryCall.method).toBe("PUT");
    expect(inventoryCall.url).toBe(
      "https://api.sandbox.ebay.com/sell/inventory/v1/inventory_item/FK-111111",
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

    const offerLookup = calls[2]!;
    expect(offerLookup.method).toBe("GET");
    expect(offerLookup.url).toContain("sku=FK-111111");
    expect(offerLookup.url).toContain("marketplace_id=EBAY_US");
    expect(offerLookup.url).toContain("format=FIXED_PRICE");

    const createOffer = calls[3]!;
    expect(createOffer.method).toBe("POST");
    expect(createOffer.url).toBe("https://api.sandbox.ebay.com/sell/inventory/v1/offer");
    const offerBody = JSON.parse(createOffer.body!);
    expect(offerBody).toMatchObject({
      sku: "FK-111111",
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
      "PUT /sell/inventory/v1/inventory_item/FK-111111",
      "GET /sell/inventory/v1/offer",
      "PUT /sell/inventory/v1/offer/offer-old",
      "POST /sell/inventory/v1/offer/offer-old/publish",
    ]);
  });

  it("refuses to republish an already-published SKU", async () => {
    const clientId = unique("sell-published");
    const { calls } = installSellMock(clientId, {
      existingOffers: [
        { offerId: "offer-live", status: "PUBLISHED", listing: { listingId: "555" } },
      ],
    });
    const adapter = new EbayMarketplaceAdapter(makeEbayConfig(clientId));
    await expect(adapter.publish(cameraPublicationRequest())).rejects.toMatchObject({
      code: "EBAY_ALREADY_PUBLISHED",
      status: 409,
    });
    expect(calls).toHaveLength(3);
    expect(calls.some((call) => call.url.includes("/publish"))).toBe(false);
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

  it("stops when the existing-offer lookup fails instead of creating a possible duplicate", async () => {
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
    expect(calls).toHaveLength(3);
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
});
