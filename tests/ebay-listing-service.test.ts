import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError, ProviderRequestError } from "@/lib/errors";
import type { EbayServerConfig } from "@/server/ebay/client";
import {
  endEbayListing,
  getEbayListingDetail,
  listAllActiveListings,
  reviseEbayListing,
} from "@/server/ebay/listing-service";
import { ebayTradingCall } from "@/server/ebay/trading-client";
import { EbayRateLimitError } from "@/server/ebay/client";

const NS = "urn:ebay:apis:eBLBaseComponents";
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
      mocked.status === 204 || mocked.body === undefined
        ? null
        : typeof mocked.body === "string"
          ? mocked.body
          : JSON.stringify(mocked.body);
    return new Response(responseBody, {
      status: mocked.status,
      headers: mocked.headers,
    });
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function config(
  clientId: string,
  overrides: Partial<EbayServerConfig> = {},
): EbayServerConfig {
  return {
    environment: "sandbox",
    clientId,
    clientSecret: "test-client-secret",
    refreshToken: "test-refresh-token",
    fulfillmentPolicyId: "ful-1",
    freeShippingFulfillmentPolicyId: null,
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

function tokenResponse(call: MockCall): MockResponse | null {
  if (call.url.endsWith("/identity/v1/oauth2/token")) {
    return { status: 200, body: { access_token: "user-token-svc", expires_in: 7200 } };
  }
  return null;
}

function isTrading(call: MockCall): boolean {
  return call.url.endsWith("/ws/api.dll");
}

function tradingCallName(call: MockCall): string {
  return call.headers["x-ebay-api-call-name"] ?? "";
}

function sellingItemXml(input: {
  id: string;
  title: string;
  price: string;
  sku?: string;
  listingType?: string;
  quantity?: number;
  quantityAvailable?: number;
  categoryId?: string;
  categoryName?: string;
  gallery?: string;
  watchCount?: number;
  currency?: string;
}): string {
  return `<Item><ItemID>${input.id}</ItemID><Title>${input.title}</Title>${
    input.sku ? `<SKU>${input.sku}</SKU>` : ""
  }<Quantity>${input.quantity ?? 1}</Quantity>${
    input.quantityAvailable !== undefined
      ? `<QuantityAvailable>${input.quantityAvailable}</QuantityAvailable>`
      : ""
  }<ListingType>${input.listingType ?? "FixedPriceItem"}</ListingType><ListingDetails><StartTime>2026-12-10T10:00:00.000Z</StartTime><EndTime>2027-01-09T10:00:00.000Z</EndTime><ViewItemURL>https://www.ebay.com/itm/${input.id}</ViewItemURL></ListingDetails><SellingStatus><CurrentPrice currencyID="${input.currency ?? "USD"}">${input.price}</CurrentPrice><QuantitySold>0</QuantitySold></SellingStatus>${
    input.gallery
      ? `<PictureDetails><GalleryURL>${input.gallery}</GalleryURL></PictureDetails>`
      : ""
  }${
    input.categoryId
      ? `<PrimaryCategory><CategoryID>${input.categoryId}</CategoryID>${
          input.categoryName ? `<CategoryName>${input.categoryName}</CategoryName>` : ""
        }</PrimaryCategory>`
      : ""
  }${input.watchCount !== undefined ? `<WatchCount>${input.watchCount}</WatchCount>` : ""}</Item>`;
}

function sellingResponse(
  itemsXml: string,
  options: { totalPages?: number; totalEntries?: number } = {},
): string {
  return `<?xml version="1.0" encoding="UTF-8"?><GetMyeBaySellingResponse xmlns="${NS}"><Timestamp>2026-12-18T12:00:00.000Z</Timestamp><Ack>Success</Ack><ActiveList><ItemArray>${itemsXml}</ItemArray><PaginationResult><TotalNumberOfPages>${options.totalPages ?? 1}</TotalNumberOfPages><TotalNumberOfEntries>${options.totalEntries ?? 0}</TotalNumberOfEntries></PaginationResult></ActiveList></GetMyeBaySellingResponse>`;
}

function getItemResponse(itemXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><GetItemResponse xmlns="${NS}"><Ack>Success</Ack><Item>${itemXml}</Item></GetItemResponse>`;
}

const externalItemXml = `
<ItemID>123456789001</ItemID>
<Title>Vintage Camera &amp; Lens</Title>
<SKU>EXT-CAM-1</SKU>
<Quantity>1</Quantity>
<QuantityAvailable>1</QuantityAvailable>
<ListingType>FixedPriceItem</ListingType>
<ListingDetails>
  <StartTime>2026-12-10T10:00:00.000Z</StartTime>
  <EndTime>2027-01-09T10:00:00.000Z</EndTime>
  <ViewItemURL>https://www.ebay.com/itm/123456789001</ViewItemURL>
</ListingDetails>
<SellingStatus><CurrentPrice currencyID="USD">89.50</CurrentPrice><QuantitySold>0</QuantitySold></SellingStatus>
<PrimaryCategory><CategoryID>15230</CategoryID><CategoryName>Cameras &amp; Photo:Film Cameras</CategoryName></PrimaryCategory>
<ConditionDisplayName>Pre-owned</ConditionDisplayName>
<ConditionID>3000</ConditionID>
<ConditionDescription>Light wear on body</ConditionDescription>
<PictureDetails>
  <GalleryURL>https://i.ebayimg.com/images/g/abc/s-l225.jpg</GalleryURL>
  <PictureURL>https://i.ebayimg.com/images/g/abc/s-l1600.jpg</PictureURL>
  <PictureURL>https://i.ebayimg.com/images/g/def/s-l1600.jpg</PictureURL>
</PictureDetails>
<ItemSpecifics>
  <NameValueList><Name>Brand</Name><Value>Nikon</Value></NameValueList>
  <NameValueList><Name>Features</Name><Value>Manual focus</Value><Value>35mm film</Value></NameValueList>
  <NameValueList><Name>Model</Name><Value>FG-20</Value></NameValueList>
</ItemSpecifics>
<Description><![CDATA[<p>Nice <b>camera</b> &amp; lens.</p><ul><li>Works well</li></ul>]]></Description>
`;

const flipkitItemXml = `
<ItemID>123456789002</ItemID>
<Title>Nikon FG-20 Film Camera Outfit</Title>
<SKU>FK-111111</SKU>
<Quantity>1</Quantity>
<QuantityAvailable>1</QuantityAvailable>
<ListingType>FixedPriceItem</ListingType>
<ListingDetails>
  <StartTime>2026-12-12T10:00:00.000Z</StartTime>
  <EndTime>2027-01-11T10:00:00.000Z</EndTime>
  <ViewItemURL>https://www.ebay.com/itm/123456789002</ViewItemURL>
</ListingDetails>
<SellingStatus><CurrentPrice currencyID="USD">185.99</CurrentPrice><QuantitySold>0</QuantitySold></SellingStatus>
<PrimaryCategory><CategoryID>15230</CategoryID><CategoryName>Cameras &amp; Photo:Film Cameras</CategoryName></PrimaryCategory>
<ConditionDisplayName>Pre-owned</ConditionDisplayName>
<ConditionID>3000</ConditionID>
<ConditionDescription>Good condition</ConditionDescription>
<PictureDetails><GalleryURL>https://i.ebayimg.com/images/g/fk/s-l225.jpg</GalleryURL></PictureDetails>
<ItemSpecifics>
  <NameValueList><Name>Brand</Name><Value>Nikon</Value></NameValueList>
  <NameValueList><Name>Model</Name><Value>FG-20</Value></NameValueList>
</ItemSpecifics>
<Description><![CDATA[<p>Original FlipKit description.</p>]]></Description>
`;

describe("eBay Trading API: list every active listing", () => {
  it("paginates GetMyeBaySelling, maps external + auction + FlipKit listings, and sends OAuth headers", async () => {
    const clientId = unique("list");
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (isTrading(call) && tradingCallName(call) === "GetMyeBaySelling") {
        const page2 = call.body?.includes("<PageNumber>2</PageNumber>");
        if (!page2) {
          return {
            status: 200,
            body: sellingResponse(
              sellingItemXml({
                id: "123456789001",
                title: "Vintage Camera &amp; Lens",
                price: "89.50",
                sku: "EXT-CAM-1",
                categoryId: "15230",
                categoryName: "Cameras &amp; Photo:Film Cameras",
                gallery: "https://i.ebayimg.com/images/g/abc/s-l225.jpg",
                watchCount: 5,
              }) +
                sellingItemXml({
                  id: "123456789002",
                  title: "Nikon FG-20 Film Camera Outfit",
                  price: "185.99",
                  sku: "FK-111111",
                  quantityAvailable: 1,
                }),
              { totalPages: 2, totalEntries: 3 },
            ),
          };
        }
        return {
          status: 200,
          body: sellingResponse(
            sellingItemXml({
              id: "123456789003",
              title: "Rare Auction Camera",
              price: "42.00",
              sku: "AUCTION-1",
              listingType: "Chinese",
            }),
            { totalPages: 2, totalEntries: 3 },
          ),
        };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });

    const result = await listAllActiveListings(config(clientId));
    expect(result.total).toBe(3);
    expect(result.listings).toHaveLength(3);
    const [external, flipkit, auction] = result.listings;
    expect(external).toMatchObject({
      id: "123456789001",
      title: "Vintage Camera & Lens",
      priceCents: 8950,
      currency: "USD",
      sku: "EXT-CAM-1",
      origin: "external",
      management: "trading_api",
      format: "fixed_price",
      categoryId: "15230",
      categoryName: "Cameras & Photo:Film Cameras",
      watchCount: 5,
      imageUrl: "https://i.ebayimg.com/images/g/abc/s-l225.jpg",
      listingUrl: "https://www.ebay.com/itm/123456789001",
      status: "active",
    });
    expect(flipkit).toMatchObject({
      id: "123456789002",
      priceCents: 18599,
      sku: "FK-111111",
      origin: "flipkit",
      management: "inventory_api",
    });
    expect(auction).toMatchObject({
      id: "123456789003",
      format: "auction",
      origin: "external",
    });

    expect(calls).toHaveLength(3); // token + 2 pages
    const tokenCall = calls[0]!;
    expect(tokenCall.url).toBe("https://api.sandbox.ebay.com/identity/v1/oauth2/token");
    expect(tokenCall.body).toContain("grant_type=refresh_token");
    const page1 = calls[1]!;
    expect(page1.url).toBe("https://api.sandbox.ebay.com/ws/api.dll");
    expect(page1.headers["x-ebay-api-call-name"]).toBe("GetMyeBaySelling");
    expect(page1.headers["x-ebay-api-siteid"]).toBe("0");
    expect(page1.headers["x-ebay-api-compatibility-level"]).toBe("1323");
    expect(page1.headers["x-ebay-api-iaf-token"]).toBe("user-token-svc");
    expect(page1.headers["content-type"]).toContain("text/xml");
    expect(page1.body).toContain("<PageNumber>1</PageNumber>");
    expect(page1.body).toContain("<EntriesPerPage>200</EntriesPerPage>");
    expect(page1.body).not.toContain("RequesterCredentials");
    expect(calls[2]!.body).toContain("<PageNumber>2</PageNumber>");
  });

  it("returns an empty list cleanly and surfaces Trading API failures", async () => {
    const emptyClient = unique("empty");
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return {
        status: 200,
        body: `<?xml version="1.0"?><GetMyeBaySellingResponse xmlns="${NS}"><Ack>Success</Ack></GetMyeBaySellingResponse>`,
      };
    });
    expect(await listAllActiveListings(config(emptyClient))).toEqual({
      listings: [],
      total: 0,
    });

    const failingClient = unique("fail-list");
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return {
        status: 200,
        body: `<?xml version="1.0"?><GetMyeBaySellingResponse xmlns="${NS}"><Ack>Failure</Ack><Errors><ErrorCode>932</ErrorCode><ShortMessage>Auth token is invalid.</ShortMessage><LongMessage>Invalid access token. Check the refresh token scopes.</LongMessage></Errors></GetMyeBaySellingResponse>`,
      };
    });
    await expect(listAllActiveListings(config(failingClient))).rejects.toThrow(
      "eBay GetMyeBaySelling failed: Invalid access token. Check the refresh token scopes.",
    );
  });
});

describe("eBay Trading API: detail, revisions, and ending external listings", () => {
  it("parses GetItem details including cleaned description, condition, specifics, and images", async () => {
    const clientId = unique("detail");
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      expect(tradingCallName(call)).toBe("GetItem");
      return { status: 200, body: getItemResponse(externalItemXml) };
    });
    const detail = await getEbayListingDetail(config(clientId), "123456789001");
    expect(detail).toMatchObject({
      id: "123456789001",
      title: "Vintage Camera & Lens",
      priceCents: 8950,
      condition: "Pre-owned",
      conditionId: 3000,
      conditionDescription: "Light wear on body",
      categoryId: "15230",
      categoryPath: "Cameras & Photo > Film Cameras",
      origin: "external",
      hasVariations: false,
    });
    expect(detail.description).toBe("Nice camera & lens.\nWorks well");
    expect(detail.itemSpecifics).toEqual([
      { name: "Brand", value: "Nikon" },
      { name: "Features", value: "Manual focus, 35mm film" },
      { name: "Model", value: "FG-20" },
    ]);
    expect(detail.imageUrls).toEqual([
      "https://i.ebayimg.com/images/g/abc/s-l1600.jpg",
      "https://i.ebayimg.com/images/g/def/s-l1600.jpg",
    ]);
    expect(calls[1]!.body).toContain("<ItemID>123456789001</ItemID>");
    expect(calls[1]!.body).toContain("<IncludeItemSpecifics>true</IncludeItemSpecifics>");
  });

  it("revises an imported external listing via ReviseFixedPriceItem with XML-escaped content", async () => {
    const clientId = unique("revise-ext");
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (tradingCallName(call) === "GetItem") {
        return { status: 200, body: getItemResponse(externalItemXml) };
      }
      if (tradingCallName(call) === "ReviseFixedPriceItem") {
        return {
          status: 200,
          body: `<?xml version="1.0"?><ReviseFixedPriceItemResponse xmlns="${NS}"><Ack>Success</Ack><ItemID>123456789001</ItemID></ReviseFixedPriceItemResponse>`,
        };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });

    const updated = await reviseEbayListing(config(clientId), "123456789001", {
      title: "Nikon FG-20 Camera & 50mm Lens — Tested",
      description: "First paragraph & details.\n\nSecond paragraph <safe>.",
      priceCents: 9950,
      conditionDescription: "Clean glass; light body wear.",
      itemSpecifics: [
        { name: "Brand", value: "Nikon" },
        { name: "Model", value: "FG-20" },
        { name: "Type", value: "35mm film camera" },
      ],
    });

    expect(updated).toMatchObject({
      title: "Nikon FG-20 Camera & 50mm Lens — Tested",
      description: "First paragraph & details.\n\nSecond paragraph <safe>.",
      priceCents: 9950,
      conditionDescription: "Clean glass; light body wear.",
      origin: "external",
    });
    expect(updated.itemSpecifics).toHaveLength(3);

    expect(
      calls.map((call) =>
        call.url.endsWith("/ws/api.dll") ? tradingCallName(call) : "token",
      ),
    ).toEqual(["token", "GetItem", "ReviseFixedPriceItem"]);
    const revise = calls[2]!;
    expect(revise.url).toBe("https://api.sandbox.ebay.com/ws/api.dll");
    expect(revise.headers["x-ebay-api-call-name"]).toBe("ReviseFixedPriceItem");
    expect(revise.headers["x-ebay-api-iaf-token"]).toBe("user-token-svc");
    const body = revise.body ?? "";
    expect(body).toContain("<ReviseFixedPriceItemRequest");
    expect(body).toContain("<ItemID>123456789001</ItemID>");
    expect(body).toContain("<Title>Nikon FG-20 Camera &amp; 50mm Lens — Tested</Title>");
    expect(body).toContain(
      "<Description>&lt;p&gt;First paragraph &amp;amp; details.&lt;/p&gt;&lt;p&gt;Second paragraph &amp;lt;safe&amp;gt;.&lt;/p&gt;</Description>",
    );
    expect(body).toContain("<DescriptionReviseMode>Replace</DescriptionReviseMode>");
    expect(body).toContain('<StartPrice currencyID="USD">99.50</StartPrice>');
    expect(body).toContain(
      "<ConditionDescription>Clean glass; light body wear.</ConditionDescription>",
    );
    expect(body).toContain(
      "<NameValueList><Name>Type</Name><Value>35mm film camera</Value></NameValueList>",
    );
    expect(body).not.toContain("RequesterCredentials");
  });

  it("blocks price edits on auction listings and uses ReviseItem/EndItem for other auction changes", async () => {
    const clientId = unique("auction-ext");
    const auctionXml = externalItemXml
      .replace(
        "<ListingType>FixedPriceItem</ListingType>",
        "<ListingType>Chinese</ListingType>",
      )
      .replace("<ItemID>123456789001</ItemID>", "<ItemID>123456789099</ItemID>");
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (tradingCallName(call) === "GetItem")
        return { status: 200, body: getItemResponse(auctionXml) };
      if (tradingCallName(call) === "ReviseItem" || tradingCallName(call) === "EndItem") {
        return {
          status: 200,
          body: `<?xml version="1.0"?><${tradingCallName(call)}Response xmlns="${NS}"><Ack>Success</Ack></${tradingCallName(call)}Response>`,
        };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });

    await expect(
      reviseEbayListing(config(clientId), "123456789099", { priceCents: 5000 }),
    ).rejects.toMatchObject({ code: "EBAY_PRICE_EDIT_UNSUPPORTED", status: 400 });
    expect(calls).toHaveLength(2);

    await reviseEbayListing(config(clientId), "123456789099", {
      title: "Rare Auction Camera — Updated",
    });
    expect(tradingCallName(calls[3]!)).toBe("ReviseItem");
    expect(calls[3]!.body).toContain("<Title>Rare Auction Camera — Updated</Title>");

    const ended = await endEbayListing(config(clientId), "123456789099");
    expect(ended).toMatchObject({ listingId: "123456789099", demo: false });
    expect(ended.message).toContain("Ended eBay listing 123456789099");
    expect(tradingCallName(calls[5]!)).toBe("EndItem");
    expect(calls[5]!.body).toContain("<EndingReason>NotAvailable</EndingReason>");
  });

  it("ends a fixed-price external listing via EndFixedPriceItem and surfaces eBay rejections", async () => {
    const clientId = unique("end-ext");
    let failEnd = false;
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (tradingCallName(call) === "GetItem")
        return { status: 200, body: getItemResponse(externalItemXml) };
      if (tradingCallName(call) === "EndFixedPriceItem") {
        if (failEnd) {
          return {
            status: 200,
            body: `<?xml version="1.0"?><EndFixedPriceItemResponse xmlns="${NS}"><Ack>Failure</Ack><Errors><ErrorCode>2115</ErrorCode><ShortMessage>Cannot end listing</ShortMessage><LongMessage>Listing has bids in the last 12 hours.</LongMessage></Errors></EndFixedPriceItemResponse>`,
          };
        }
        return {
          status: 200,
          body: `<?xml version="1.0"?><EndFixedPriceItemResponse xmlns="${NS}"><Ack>Success</Ack></EndFixedPriceItemResponse>`,
        };
      }
      throw new Error(`Unexpected fetch`);
    });

    const result = await endEbayListing(config(clientId), "123456789001");
    expect(result).toMatchObject({ listingId: "123456789001", demo: false });
    const endCall = calls[2]!;
    expect(tradingCallName(endCall)).toBe("EndFixedPriceItem");
    expect(endCall.body).toContain("<ItemID>123456789001</ItemID>");
    expect(endCall.body).toContain("<EndingReason>NotAvailable</EndingReason>");

    failEnd = true;
    await expect(endEbayListing(config(clientId), "123456789001")).rejects.toThrow(
      "eBay EndFixedPriceItem failed: Listing has bids in the last 12 hours.",
    );
  });
});

describe("eBay Inventory API actions for FlipKit-created listings", () => {
  function inventoryHandler(call: MockCall): MockResponse | null {
    const token = tokenResponse(call);
    if (token) return token;
    if (isTrading(call) && tradingCallName(call) === "GetItem") {
      return { status: 200, body: getItemResponse(flipkitItemXml) };
    }
    if (call.method === "GET" && call.url.includes("/sell/inventory/v1/offer?")) {
      return {
        status: 200,
        body: {
          offers: [
            {
              offerId: "offer-1",
              status: "PUBLISHED",
              listedDate: "2026-12-12T10:05:00.000Z",
              soldQuantity: 0,
              availableQuantity: 1,
              categoryId: "15230",
              includeCatalogProductDetails: false,
              listing: { listingId: "123456789002" },
              bestOfferTerms: {
                bestOfferEnabled: true,
                bestOfferAutoAcceptPrice: { value: "180.00", currency: "USD" },
                minimumBestOfferPrice: { value: "160.00", currency: "USD" },
              },
              shippingCostOverrides: [
                {
                  priority: 1,
                  shippingService: "USPSGroundAdvantage",
                  shippingServiceCost: { value: "0.00", currency: "USD" },
                  additionalShippingCost: { value: "0.00", currency: "USD" },
                  surchargeAmount: { value: "0.00", currency: "USD" },
                },
              ],
              listingDuration: "GTC",
              quantityLimitPerBuyer: 2,
              storeCategoryNames: ["Film Cameras"],
              tax: { applyTax: true, taxType: "STATE_SALES_TAX" },
              listingPolicies: {
                fulfillmentPolicyId: "offer-ful",
                paymentPolicyId: "offer-pay",
                returnPolicyId: "offer-ret",
                eBayPlusIfEligible: false,
              },
              pricingSummary: { price: { value: "185.99", currency: "USD" } },
              merchantLocationKey: "offer-loc",
            },
          ],
        },
      };
    }
    if (
      call.method === "GET" &&
      call.url.includes("/sell/inventory/v1/inventory_item/FK-111111")
    ) {
      return {
        status: 200,
        body: {
          sku: "FK-111111",
          condition: "USED_GOOD",
          conditionDescription: "Good condition",
          availability: { shipToLocationAvailability: { quantity: 1 } },
          packageWeightAndSize: { weight: { value: 34, unit: "OUNCE" } },
          product: {
            title: "Nikon FG-20 Film Camera Outfit",
            description: "<p>Original FlipKit description.</p>",
            aspects: { Brand: ["Nikon"], Model: ["FG-20"] },
            imageUrls: ["https://signed.example/photo.jpg"],
          },
        },
      };
    }
    if (
      call.method === "PUT" &&
      call.url.includes("/sell/inventory/v1/inventory_item/FK-111111")
    ) {
      return { status: 204 };
    }
    if (call.method === "PUT" && call.url.endsWith("/sell/inventory/v1/offer/offer-1")) {
      return { status: 204 };
    }
    if (
      call.method === "POST" &&
      call.url.endsWith("/sell/inventory/v1/offer/offer-1/withdraw")
    ) {
      return { status: 200, body: { listingId: "123456789002" } };
    }
    throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
  }

  it("revises a FlipKit-created listing through the Inventory API (inventory item + published offer)", async () => {
    const clientId = unique("revise-inv");
    const { calls } = stubFetch((call) => {
      const response = inventoryHandler(call);
      if (response) return response;
      throw new Error("Unreachable");
    });

    const updated = await reviseEbayListing(config(clientId), "123456789002", {
      title: "Nikon FG-20 Outfit — Tested & Ready",
      description: "Fresh paragraph one.\n\nFresh paragraph two.",
      priceCents: 19999,
      conditionDescription: "Good condition with light wear.",
      itemSpecifics: [
        { name: "Brand", value: "Nikon" },
        { name: "Model", value: "FG-20" },
        { name: "Lens", value: "50mm f/1.8" },
      ],
    });

    expect(updated).toMatchObject({
      title: "Nikon FG-20 Outfit — Tested & Ready",
      priceCents: 19999,
      description: "Fresh paragraph one.\n\nFresh paragraph two.",
      conditionDescription: "Good condition with light wear.",
      origin: "flipkit",
    });
    expect(updated.itemSpecifics).toHaveLength(3);

    const sequence = calls.map((call) => `${call.method} ${new URL(call.url).pathname}`);
    expect(sequence).toEqual([
      "POST /identity/v1/oauth2/token",
      "POST /ws/api.dll",
      "GET /sell/inventory/v1/offer",
      "GET /sell/inventory/v1/inventory_item/FK-111111",
      "PUT /sell/inventory/v1/inventory_item/FK-111111",
      "PUT /sell/inventory/v1/offer/offer-1",
    ]);

    const offerLookup = calls[2]!;
    expect(offerLookup.url).toContain("sku=FK-111111");
    expect(offerLookup.url).toContain("marketplace_id=EBAY_US");
    expect(offerLookup.headers.authorization).toBe("Bearer user-token-svc");

    const inventoryPut = calls[4]!;
    expect(inventoryPut.headers["content-language"]).toBe("en-US");
    const inventoryBody = JSON.parse(inventoryPut.body!);
    expect(inventoryBody.product.title).toBe("Nikon FG-20 Outfit — Tested & Ready");
    expect(inventoryBody.product.description).toBe(
      "<p>Fresh paragraph one.</p><p>Fresh paragraph two.</p>",
    );
    expect(JSON.parse(calls[5]!.body!).listingDescription).toBe(
      "<p>Fresh paragraph one.</p><p>Fresh paragraph two.</p>",
    );
    expect(inventoryBody.product.aspects).toEqual({
      Brand: ["Nikon"],
      Model: ["FG-20"],
      Lens: ["50mm f/1.8"],
    });
    expect(inventoryBody.product.imageUrls).toEqual(["https://signed.example/photo.jpg"]);
    expect(inventoryBody.condition).toBe("USED_GOOD");
    expect(inventoryBody.conditionDescription).toBe("Good condition with light wear.");
    expect(inventoryBody.availability).toEqual({
      shipToLocationAvailability: { quantity: 1 },
    });
    expect(inventoryBody.packageWeightAndSize).toEqual({
      weight: { value: 34, unit: "OUNCE" },
    });

    const offerPut = calls[5]!;
    const offerBody = JSON.parse(offerPut.body!);
    expect(offerBody).toMatchObject({
      sku: "FK-111111",
      marketplaceId: "EBAY_US",
      format: "FIXED_PRICE",
      availableQuantity: 1,
      categoryId: "15230",
      merchantLocationKey: "offer-loc",
      includeCatalogProductDetails: false,
      listingPolicies: {
        fulfillmentPolicyId: "offer-ful",
        paymentPolicyId: "offer-pay",
        returnPolicyId: "offer-ret",
      },
      pricingSummary: { price: { value: "199.99", currency: "USD" } },
    });
    expect(offerBody.listingDescription).toContain("<p>Fresh paragraph one.</p>");
    // Existing writable offer fields survive the update instead of being dropped.
    expect(offerBody.bestOfferTerms).toEqual({
      bestOfferEnabled: true,
      bestOfferAutoAcceptPrice: { value: "180.00", currency: "USD" },
      minimumBestOfferPrice: { value: "160.00", currency: "USD" },
    });
    expect(offerBody.shippingCostOverrides).toEqual([
      {
        priority: 1,
        shippingService: "USPSGroundAdvantage",
        shippingServiceCost: { value: "0.00", currency: "USD" },
        additionalShippingCost: { value: "0.00", currency: "USD" },
        surchargeAmount: { value: "0.00", currency: "USD" },
      },
    ]);
    expect(offerBody.listingDuration).toBe("GTC");
    expect(offerBody.quantityLimitPerBuyer).toBe(2);
    expect(offerBody.storeCategoryNames).toEqual(["Film Cameras"]);
    expect(offerBody.tax).toEqual({ applyTax: true, taxType: "STATE_SALES_TAX" });
    expect(offerBody.listingPolicies.eBayPlusIfEligible).toBe(false);
    // Response-only Offer fields are stripped before PUT.
    expect(offerBody).not.toHaveProperty("offerId");
    expect(offerBody).not.toHaveProperty("status");
    expect(offerBody).not.toHaveProperty("listing");
    expect(offerBody).not.toHaveProperty("listedDate");
    expect(offerBody).not.toHaveProperty("soldQuantity");
  });

  it("withdraws the published Inventory API offer when ending a FlipKit-created listing", async () => {
    const clientId = unique("end-inv");
    const { calls } = stubFetch((call) => {
      const response = inventoryHandler(call);
      if (response) return response;
      throw new Error("Unreachable");
    });
    const result = await endEbayListing(config(clientId), "123456789002");
    expect(result).toMatchObject({ listingId: "123456789002", demo: false });
    expect(
      calls.some(
        (call) => call.method === "POST" && call.url.endsWith("/offer/offer-1/withdraw"),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) => isTrading(call) && tradingCallName(call) === "EndFixedPriceItem",
      ),
    ).toBe(false);
  });

  it("returns a clear conflict when a FlipKit SKU has no published Inventory API offer", async () => {
    const clientId = unique("no-offer");
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (isTrading(call)) return { status: 200, body: getItemResponse(flipkitItemXml) };
      if (call.method === "GET" && call.url.includes("/sell/inventory/v1/offer?")) {
        return {
          status: 200,
          body: { offers: [{ offerId: "draft-offer", status: "UNPUBLISHED" }] },
        };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });
    const failure = reviseEbayListing(config(clientId), "123456789002", {
      title: "New title",
    });
    await expect(failure).rejects.toBeInstanceOf(AppError);
    await expect(failure).rejects.toMatchObject({
      code: "EBAY_OFFER_NOT_FOUND",
      status: 409,
    });
    expect(calls).toHaveLength(3);
  });

  it("preserves existing inventory and offer HTML for title/price-only partial edits", async () => {
    const clientId = unique("revise-html-preserve");
    const originalInventoryHtml =
      "<div><p>Original <strong>inventory</strong> HTML &amp; copy</p></div>";
    const originalOfferHtml =
      "<div><p>Original <strong>offer</strong> HTML &amp; copy</p></div>";
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (isTrading(call) && tradingCallName(call) === "GetItem") {
        return { status: 200, body: getItemResponse(flipkitItemXml) };
      }
      if (call.method === "GET" && call.url.includes("/sell/inventory/v1/offer?")) {
        return {
          status: 200,
          body: {
            offers: [
              {
                offerId: "offer-html",
                status: "PUBLISHED",
                sku: "FK-111111",
                availableQuantity: 1,
                categoryId: "15230",
                listing: { listingId: "123456789002" },
                listingPolicies: {
                  fulfillmentPolicyId: "offer-ful",
                  paymentPolicyId: "offer-pay",
                  returnPolicyId: "offer-ret",
                },
                pricingSummary: { price: { value: "185.99", currency: "USD" } },
                listingDescription: originalOfferHtml,
                merchantLocationKey: "offer-loc",
              },
            ],
          },
        };
      }
      if (
        call.method === "GET" &&
        call.url.includes("/sell/inventory/v1/inventory_item/FK-111111")
      ) {
        return {
          status: 200,
          body: {
            sku: "FK-111111",
            condition: "USED_GOOD",
            availability: { shipToLocationAvailability: { quantity: 1 } },
            product: {
              title: "Nikon FG-20 Film Camera Outfit",
              description: originalInventoryHtml,
              aspects: { Brand: ["Nikon"] },
              imageUrls: ["https://signed.example/photo.jpg"],
            },
          },
        };
      }
      if (call.method === "PUT" && call.url.includes("/inventory_item/")) {
        return { status: 204 };
      }
      if (call.method === "PUT" && call.url.endsWith("/offer/offer-html")) {
        return { status: 204 };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });

    await reviseEbayListing(config(clientId), "123456789002", {
      title: "Title only update",
      priceCents: 20000,
    });

    const puts = calls.filter((call) => call.method === "PUT");
    expect(puts).toHaveLength(2);
    const inventoryPut = puts.find((call) => call.url.includes("/inventory_item/"));
    const offerPut = puts.find((call) => call.url.includes("/offer/"));
    const inventoryBody = JSON.parse(inventoryPut!.body!);
    const offerBody = JSON.parse(offerPut!.body!);
    expect(inventoryBody.product.title).toBe("Title only update");
    expect(inventoryBody.product.description).toBe(originalInventoryHtml);
    expect(offerBody.listingDescription).toBe(originalOfferHtml);
    expect(offerBody.pricingSummary.price.value).toBe("200.00");
    expect(offerBody.listingDescription).not.toContain("200.00");
  });

  it("handles valid numeric HTML entities and ignores out-of-range code points", async () => {
    const clientId = unique("entities");
    const descriptionXml =
      "<p>Code &#x41; &#x110000; &#999999999; &#xD800; &#x1F600; ok</p>";
    const itemXml = externalItemXml.replace(
      /<Description>[\s\S]*?<\/Description>/,
      `<Description><![CDATA[${descriptionXml}]]></Description>`,
    );
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return { status: 200, body: getItemResponse(itemXml) };
    });
    const detail = await getEbayListingDetail(config(clientId), "123456789001");
    expect(detail.description).toContain("Code A");
    expect(detail.description).toContain("\u{1F600}");
    expect(detail.description).not.toContain("&#");
  });

  it("refuses to revise or end when the published offer belongs to a different listing ID", async () => {
    const clientId = unique("offer-mismatch");
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (isTrading(call) && tradingCallName(call) === "GetItem") {
        return { status: 200, body: getItemResponse(flipkitItemXml) };
      }
      if (call.method === "GET" && call.url.includes("/sell/inventory/v1/offer?")) {
        return {
          status: 200,
          body: {
            offers: [
              {
                offerId: "offer-other-1",
                status: "PUBLISHED",
                listing: { listingId: "999999999999" },
              },
              {
                offerId: "offer-other-2",
                status: "PUBLISHED",
                listing: { listingId: "888888888888" },
              },
            ],
          },
        };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });

    await expect(
      reviseEbayListing(config(clientId), "123456789002", { title: "New title" }),
    ).rejects.toMatchObject({ code: "EBAY_OFFER_NOT_FOUND", status: 409 });
    await expect(endEbayListing(config(clientId), "123456789002")).rejects.toMatchObject({
      code: "EBAY_OFFER_NOT_FOUND",
      status: 409,
    });

    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    expect(calls.some((call) => call.url.includes("/withdraw"))).toBe(false);
    expect(calls.some((call) => call.url.includes("/offer/offer-other"))).toBe(false);
    expect(calls.some((call) => call.url.includes("/inventory_item/"))).toBe(false);
  });

  it("surfaces Inventory API update failures with the eBay message", async () => {
    const clientId = unique("inv-fail");
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (isTrading(call)) return { status: 200, body: getItemResponse(flipkitItemXml) };
      if (call.method === "GET" && call.url.includes("/sell/inventory/v1/offer?")) {
        return {
          status: 200,
          body: {
            offers: [
              {
                offerId: "offer-1",
                status: "PUBLISHED",
                listing: { listingId: "123456789002" },
              },
            ],
          },
        };
      }
      if (call.method === "GET" && call.url.includes("/inventory_item/")) {
        return {
          status: 200,
          body: { product: { title: "Old", aspects: {}, imageUrls: [] } },
        };
      }
      if (call.method === "PUT" && call.url.includes("/inventory_item/")) {
        return {
          status: 400,
          body: {
            errors: [
              {
                message: "Invalid aspect",
                longMessage: "Aspect 'Lens' is not allowed in this category.",
              },
            ],
          },
        };
      }
      throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
    });
    const failure = reviseEbayListing(config(clientId), "123456789002", {
      itemSpecifics: [{ name: "Lens", value: "50mm" }],
    });
    await expect(failure).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(failure).rejects.toThrow(
      "eBay inventory update failed (400): Aspect 'Lens' is not allowed in this category.",
    );
  });
});

describe("eBay Trading API error parsing", () => {
  it("reads direct <Errors> elements and prefers LongMessage over ShortMessage", async () => {
    const clientId = unique("errors-direct");
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return {
        status: 200,
        body: `<?xml version="1.0"?><ReviseFixedPriceItemResponse xmlns="${NS}"><Ack>Failure</Ack><Errors><ErrorCode>10007</ErrorCode><ShortMessage>Internal error to the application.</ShortMessage><LongMessage>Invalid access token. Check the refresh token scopes.</LongMessage></Errors><Errors><ErrorCode>932</ErrorCode><ShortMessage>Auth token is invalid.</ShortMessage></Errors></ReviseFixedPriceItemResponse>`,
      };
    });
    await expect(
      ebayTradingCall(
        config(clientId),
        "ReviseFixedPriceItem",
        "<ItemID>123456789001</ItemID>",
      ),
    ).rejects.toThrow(
      "eBay ReviseFixedPriceItem failed: Invalid access token. Check the refresh token scopes.",
    );
    expect(calls).toHaveLength(2);

    const shortClientId = unique("errors-short");
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return {
        status: 200,
        body: `<?xml version="1.0"?><EndFixedPriceItemResponse xmlns="${NS}"><Ack>Failure</Ack><Errors><ErrorCode>1047</ErrorCode><ShortMessage>Listing has ended.</ShortMessage></Errors></EndFixedPriceItemResponse>`,
      };
    });
    await expect(
      ebayTradingCall(
        config(shortClientId),
        "EndFixedPriceItem",
        "<ItemID>123456789001</ItemID>",
      ),
    ).rejects.toThrow("eBay EndFixedPriceItem failed: Listing has ended.");
  });

  it("keeps a defensive fallback for nested <Error> payloads", async () => {
    const clientId = unique("errors-nested");
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return {
        status: 200,
        body: `<?xml version="1.0"?><ReviseItemResponse xmlns="${NS}"><Ack>Failure</Ack><Errors><Error><ErrorCode>10</ErrorCode><ShortMessage>Nested error</ShortMessage><LongMessage>Nested long message.</LongMessage></Error></Errors></ReviseItemResponse>`,
      };
    });
    await expect(
      ebayTradingCall(config(clientId), "ReviseItem", "<ItemID>123456789001</ItemID>"),
    ).rejects.toThrow("eBay ReviseItem failed: Nested long message.");
  });

  it("refreshes the cached Trading API token and retries once on 401", async () => {
    const clientId = unique("trading-401");
    let tokenRequests = 0;
    const apiTokens: string[] = [];
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) {
        tokenRequests += 1;
        return {
          status: 200,
          body: { access_token: `trading-token-${tokenRequests}`, expires_in: 7200 },
        };
      }
      apiTokens.push(call.headers["x-ebay-api-iaf-token"] ?? "");
      if (apiTokens.length === 1) return { status: 401, body: "" };
      return {
        status: 200,
        body: `<?xml version="1.0"?><GetItemResponse xmlns="${NS}"><Ack>Success</Ack></GetItemResponse>`,
      };
    });
    const result = await ebayTradingCall(
      config(clientId),
      "GetItem",
      "<ItemID>123456789001</ItemID>",
    );
    expect(result).toMatchObject({ Ack: "Success" });
    expect(tokenRequests).toBe(2);
    expect(apiTokens).toEqual(["trading-token-1", "trading-token-2"]);
  });

  it("preserves 429 status and Retry-After from the Trading API", async () => {
    const clientId = unique("trading-429");
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return { status: 429, headers: { "Retry-After": "17" }, body: "" };
    });
    const failure = ebayTradingCall(
      config(clientId),
      "GetItem",
      "<ItemID>123456789001</ItemID>",
    );
    await expect(failure).rejects.toBeInstanceOf(EbayRateLimitError);
    await expect(failure).rejects.toMatchObject({
      status: 429,
      retryAfter: "17",
      message: expect.stringContaining("Retry-After: 17"),
    });
  });

  it("redacts emails and token markers from Trading API error messages", async () => {
    const clientId = unique("trading-redact");
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return {
        status: 200,
        body: `<?xml version="1.0"?><ReviseItemResponse xmlns="${NS}"><Ack>Failure</Ack><Errors><ErrorCode>10</ErrorCode><ShortMessage>Contact buyer jane@example.com with Bearer super-secret-token-mark using test-refresh-token.</ShortMessage></Errors></ReviseItemResponse>`,
      };
    });
    const error = await ebayTradingCall(
      config(clientId),
      "ReviseItem",
      "<ItemID>123456789001</ItemID>",
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain("[email redacted]");
    expect(message).not.toContain("jane@example.com");
    expect(message).not.toContain("super-secret-token-mark");
    expect(message).not.toContain("test-refresh-token");
  });
});
