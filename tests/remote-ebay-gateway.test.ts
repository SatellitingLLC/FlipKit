import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  EbayEndResult,
  EbayListingAiEditDraft,
  EbayListingDetail,
  EbayListingSummary,
  EbayListingsResult,
} from "@/features/ebay/types";
import { RemoteEbayGateway } from "@/features/ebay/remote-gateway";
import {
  ebayAiEditDraftSchema,
  ebayEndResultSchema,
  ebayListingDetailSchema,
  ebayListingsResultSchema,
} from "@/lib/schemas";

const LISTING_ID = "123456789001";
const NOW = "2026-12-18T12:00:00.000Z";

type MockCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
  cache?: RequestCache;
};

function stubFetch(handler: (call: MockCall) => { status?: number; body: unknown }) {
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
    const body = typeof init?.body === "string" ? init.body : null;
    const call: MockCall = {
      url,
      method: init?.method ?? "GET",
      headers,
      body,
      cache: init?.cache,
    };
    calls.push(call);
    const mocked = handler(call);
    return new Response(JSON.stringify(mocked.body ?? null), {
      status: mocked.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const listingSummary: EbayListingSummary = {
  id: LISTING_ID,
  title: "Nikon FG-20 35mm film camera with 50mm lens",
  priceCents: 18599,
  currency: "USD",
  quantity: 1,
  quantityAvailable: 1,
  quantitySold: 0,
  imageUrl: "https://i.ebayimg.com/images/g/abc/s-l225.jpg",
  listingUrl: `https://www.ebay.com/itm/${LISTING_ID}`,
  format: "fixed_price",
  startTime: "2026-12-10T10:00:00.000Z",
  endTime: "2027-01-09T10:00:00.000Z",
  timeLeft: "P21DT",
  sku: "FK-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  origin: "flipkit",
  management: "inventory_api",
  status: "active",
  categoryId: "15230",
  categoryName: "Film Cameras",
  watchCount: 4,
};

const listingDetail: EbayListingDetail = {
  ...listingSummary,
  description: "Nice camera & lens.",
  condition: "Pre-owned",
  conditionId: 3000,
  conditionDescription: "Light wear on body",
  itemSpecifics: [{ name: "Brand", value: "Nikon" }],
  imageUrls: ["https://i.ebayimg.com/images/g/abc/s-l1600.jpg"],
  categoryPath: "Cameras & Photo > Film Cameras",
  hasVariations: false,
};

const listingsResult: EbayListingsResult = {
  listings: [listingSummary],
  total: 1,
  source: "ebay",
  demo: false,
  fetchedAt: NOW,
  note: "All active listings on your eBay seller account.",
};

const endResult: EbayEndResult = {
  listingId: LISTING_ID,
  endedAt: NOW,
  demo: false,
  message: `Ended eBay listing ${LISTING_ID}.`,
};

const aiEditDraft: EbayListingAiEditDraft = {
  listingId: LISTING_ID,
  generatedAt: NOW,
  source: "demo",
  demo: true,
  modelLabel: "Demo listing refresh",
  current: {
    title: listingDetail.title,
    priceCents: listingDetail.priceCents,
    description: listingDetail.description,
    conditionDescription: listingDetail.conditionDescription ?? "",
    itemSpecifics: listingDetail.itemSpecifics,
  },
  proposed: {
    title: "Nikon FG-20 Film Camera with 50mm Lens — Tested",
    priceCents: 19999,
    description: "Nice camera & lens. Fully tested.",
    conditionDescription: "Light wear on body",
    itemSpecifics: listingDetail.itemSpecifics,
    keywords: ["Nikon FG-20", "35mm film camera"],
  },
  changes: [
    {
      field: "title",
      label: "Title",
      before: listingDetail.title,
      after: "Nikon FG-20 Film Camera with 50mm Lens — Tested",
      reason: "Clarify the included lens.",
    },
  ],
  pricing: {
    currentCents: 18599,
    recommendedCents: 19999,
    quickSaleCents: 17500,
    highCents: 22500,
    suggestedPriceCents: 19999,
    researchSource: "demo",
    compCount: 3,
    conditionMultiplier: 1,
    rationale: ["Demo comps"],
  },
  summary: "Refreshed title and price.",
  warnings: [],
  disclaimer: "Demo draft — review before applying.",
};

describe("RemoteEbayGateway API envelope contracts", () => {
  it("list() parses the listings API envelope", async () => {
    const { calls } = stubFetch(() => ({ body: listingsResult }));
    const result = await new RemoteEbayGateway().list();

    expect(result).toEqual(listingsResult);
    expect(ebayListingsResultSchema.parse(result)).toEqual(listingsResult);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "/api/ebay/listings",
      method: "GET",
      body: null,
      cache: "no-store",
    });
  });

  it("get() unwraps and parses the { listing } detail envelope", async () => {
    const { calls } = stubFetch(() => ({ body: { listing: listingDetail } }));
    const result = await new RemoteEbayGateway().get(LISTING_ID);

    expect(result).toEqual(listingDetail);
    expect(ebayListingDetailSchema.parse(result)).toEqual(listingDetail);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `/api/ebay/listings/${LISTING_ID}`,
      method: "GET",
      body: null,
      cache: "no-store",
    });
  });

  it("revise() unwraps and parses the { listing } envelope and sends the patch", async () => {
    const patch = { title: "Updated title", priceCents: 19999 };
    const revised = { ...listingDetail, ...patch };
    const { calls } = stubFetch(() => ({ body: { listing: revised } }));
    const result = await new RemoteEbayGateway().revise(LISTING_ID, patch);

    expect(result).toEqual(revised);
    expect(ebayListingDetailSchema.parse(result)).toEqual(revised);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `/api/ebay/listings/${LISTING_ID}`,
      method: "PATCH",
      cache: "no-store",
    });
    expect(calls[0]?.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[0]!.body!)).toEqual({ patch });
  });

  it("end() unwraps and parses the { result } envelope", async () => {
    const { calls } = stubFetch(() => ({ body: { result: endResult } }));
    const result = await new RemoteEbayGateway().end(LISTING_ID);

    expect(result).toEqual(endResult);
    expect(ebayEndResultSchema.parse(result)).toEqual(endResult);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `/api/ebay/listings/${LISTING_ID}`,
      method: "DELETE",
      body: null,
      cache: "no-store",
    });
  });

  it("aiEdit() unwraps and parses the { draft } envelope", async () => {
    const { calls } = stubFetch(() => ({ body: { draft: aiEditDraft } }));
    const result = await new RemoteEbayGateway().aiEdit(LISTING_ID);

    expect(result).toEqual(aiEditDraft);
    expect(ebayAiEditDraftSchema.parse(result)).toEqual(aiEditDraft);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `/api/ebay/listings/${LISTING_ID}/ai-edit`,
      method: "POST",
      cache: "no-store",
    });
    expect(calls[0]?.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[0]!.body!)).toEqual({});
  });
});
