import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  buildSampleItem,
  SAMPLE_ITEM_IDS,
  type SampleSeed,
} from "@/features/demo/sample-inventory";
import type { EbayListingDetail } from "@/features/ebay/types";
import type { InventoryItem } from "@/features/inventory/types";
import type { MarketplacePublication } from "@/features/listings/types";
import { UnauthorizedError } from "@/lib/errors";
import { POST as publishPOST } from "@/app/api/marketplace/publish/route";
import { GET as listingsGET } from "@/app/api/ebay/listings/route";
import {
  DELETE as listingDELETE,
  GET as listingDetailGET,
  PATCH as listingPATCH,
} from "@/app/api/ebay/listings/[listingId]/route";
import { POST as aiEditPOST } from "@/app/api/ebay/listings/[listingId]/ai-edit/route";

const mocks = vi.hoisted(() => ({
  requireServerUser: vi.fn(),
  inventoryGet: vi.fn(),
  inventoryUpdate: vi.fn(),
  photoListByItem: vi.fn(),
  createSignedUrls: vi.fn(),
  resolveMarketplaceAdapter: vi.fn(),
  adapterPublish: vi.fn(),
  resolveEbayListingConfig: vi.fn(),
  listAllActiveListings: vi.fn(),
  getEbayListingDetail: vi.fn(),
  reviseEbayListing: vi.fn(),
  endEbayListing: vi.fn(),
  resolveListingRevisionProvider: vi.fn(),
  resolveResearchProvider: vi.fn(),
  generateEbayListingEditDraft: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: vi.fn(async () => undefined),
  };
});

vi.mock("@/lib/supabase/server", () => ({
  requireServerUser: (...args: unknown[]) => mocks.requireServerUser(...args),
}));

vi.mock("@/features/inventory/supabase-repository", () => ({
  SupabaseInventoryRepository: class {
    get(...args: unknown[]) {
      return mocks.inventoryGet(...args);
    }
    update(...args: unknown[]) {
      return mocks.inventoryUpdate(...args);
    }
  },
}));

vi.mock("@/features/photos/supabase-repository", () => ({
  SupabasePhotoRepository: class {
    listByItem(...args: unknown[]) {
      return mocks.photoListByItem(...args);
    }
  },
}));

vi.mock("@/server/providers", () => ({
  resolveMarketplaceAdapter: (...args: unknown[]) =>
    mocks.resolveMarketplaceAdapter(...args),
  resolveEbayListingConfig: (...args: unknown[]) =>
    mocks.resolveEbayListingConfig(...args),
  resolveListingRevisionProvider: (...args: unknown[]) =>
    mocks.resolveListingRevisionProvider(...args),
  resolveResearchProvider: (...args: unknown[]) => mocks.resolveResearchProvider(...args),
}));

vi.mock("@/server/ebay/listing-service", () => ({
  listAllActiveListings: (...args: unknown[]) => mocks.listAllActiveListings(...args),
  getEbayListingDetail: (...args: unknown[]) => mocks.getEbayListingDetail(...args),
  reviseEbayListing: (...args: unknown[]) => mocks.reviseEbayListing(...args),
  endEbayListing: (...args: unknown[]) => mocks.endEbayListing(...args),
}));

vi.mock("@/server/ebay/ai-edit-service", () => ({
  generateEbayListingEditDraft: (...args: unknown[]) =>
    mocks.generateEbayListingEditDraft(...args),
}));

const OWNER_ID = "seller-owner-user";
const OTHER_ID = "other-user";
const LISTING_ID = "1234567890";
const NOW = new Date("2026-12-18T12:00:00.000Z");

const ENV_KEYS = ["EBAY_SELLER_USER_IDS"] as const;
const saved = new Map<string, string | undefined>();

const cameraSeed: SampleSeed = {
  key: "camera",
  id: SAMPLE_ITEM_IDS.camera,
  slug: "camera",
  hint: "Nikon FG-20 35mm film camera with 50mm lens",
  costBasisCents: 6500,
  status: "ready",
  daysAgo: 1,
};

const livePublication: MarketplacePublication = {
  marketplace: "ebay",
  mode: "live",
  status: "published",
  externalId: "1234567890123",
  listingUrl: "https://sandbox.ebay.com/itm/1234567890123",
  publishedAt: NOW.toISOString(),
  message: "Published to eBay sandbox.",
  error: null,
};

const listingDetail: EbayListingDetail = {
  id: LISTING_ID,
  title: "Nikon FG-20 35mm film camera with 50mm lens",
  priceCents: 18599,
  currency: "USD",
  quantity: 1,
  quantityAvailable: 1,
  quantitySold: 0,
  imageUrl: null,
  listingUrl: `https://sandbox.ebay.com/itm/${LISTING_ID}`,
  format: "fixed_price",
  startTime: null,
  endTime: null,
  timeLeft: null,
  sku: "FK-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  origin: "flipkit",
  management: "inventory_api",
  status: "active",
  categoryId: "15230",
  categoryName: "Film Cameras",
  watchCount: 0,
  description: "Test listing description",
  condition: "Used",
  conditionId: 3000,
  conditionDescription: "Good condition",
  itemSpecifics: [{ name: "Brand", value: "Nikon" }],
  imageUrls: [],
  categoryPath: "Cameras & Photo > Film Cameras",
  hasVariations: false,
};

let currentItem: InventoryItem;

function sampleItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  const base = buildSampleItem(cameraSeed, OWNER_ID, NOW);
  return {
    ...base,
    listing: { ...base.listing!, categoryId: "15230", status: "ready" },
    ...overrides,
  };
}

function makeSupabase() {
  return {
    storage: {
      from: vi.fn(() => ({ createSignedUrls: mocks.createSignedUrls })),
    },
  };
}

function makeRequest(body?: unknown, method = "POST"): Request {
  return new Request("http://localhost/api/test", {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function publishBody(item: InventoryItem = currentItem) {
  return { itemId: item.id, listing: item.listing! };
}

function listingContext() {
  return { params: Promise.resolve({ listingId: LISTING_ID }) };
}

beforeAll(() => {
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
});

beforeEach(() => {
  vi.resetAllMocks();
  for (const key of ENV_KEYS) delete process.env[key];
  vi.stubEnv("NODE_ENV", "test");

  currentItem = sampleItem();
  mocks.requireServerUser.mockImplementation(async () => ({
    supabase: makeSupabase(),
    user: { id: OWNER_ID },
  }));
  mocks.inventoryGet.mockImplementation(async () => currentItem);
  mocks.inventoryUpdate.mockImplementation(
    async (_userId: string, _id: string, patch: Partial<InventoryItem>) => ({
      ...currentItem,
      ...patch,
    }),
  );
  mocks.photoListByItem.mockResolvedValue([]);
  mocks.createSignedUrls.mockResolvedValue({ data: [], error: null });
  mocks.adapterPublish.mockResolvedValue(livePublication);
  mocks.resolveMarketplaceAdapter.mockReturnValue({
    id: "ebay",
    label: "eBay Sell API",
    mode: "live",
    configured: true,
    publish: mocks.adapterPublish,
  });
  mocks.resolveEbayListingConfig.mockReturnValue({
    environment: "sandbox",
    marketplaceId: "EBAY_US",
  });
  mocks.listAllActiveListings.mockResolvedValue({ listings: [listingDetail], total: 1 });
  mocks.getEbayListingDetail.mockResolvedValue(listingDetail);
  mocks.reviseEbayListing.mockResolvedValue({ ...listingDetail, title: "Revised title" });
  mocks.endEbayListing.mockResolvedValue({
    listingId: LISTING_ID,
    endedAt: NOW.toISOString(),
    demo: false,
    message: `Ended eBay listing ${LISTING_ID}.`,
  });
  mocks.resolveListingRevisionProvider.mockReturnValue({
    id: "demo",
    label: "Demo listing refresh",
    demo: true,
  });
  mocks.resolveResearchProvider.mockReturnValue({ id: "demo", demo: true });
  mocks.generateEbayListingEditDraft.mockResolvedValue({ listingId: LISTING_ID });
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const sellerRouteCases = [
  {
    name: "POST /api/marketplace/publish",
    invoke: () => publishPOST(makeRequest(publishBody())),
    blockedSpies: [
      mocks.resolveMarketplaceAdapter,
      mocks.inventoryGet,
      mocks.adapterPublish,
      mocks.inventoryUpdate,
    ],
  },
  {
    name: "GET /api/ebay/listings",
    invoke: () => listingsGET(),
    blockedSpies: [mocks.resolveEbayListingConfig, mocks.listAllActiveListings],
  },
  {
    name: "GET /api/ebay/listings/[listingId]",
    invoke: () =>
      listingDetailGET(
        new Request(`http://localhost/api/ebay/listings/${LISTING_ID}`),
        listingContext(),
      ),
    blockedSpies: [mocks.resolveEbayListingConfig, mocks.getEbayListingDetail],
  },
  {
    name: "PATCH /api/ebay/listings/[listingId]",
    invoke: () =>
      listingPATCH(
        makeRequest({ patch: { title: "Updated title" } }, "PATCH"),
        listingContext(),
      ),
    blockedSpies: [mocks.resolveEbayListingConfig, mocks.reviseEbayListing],
  },
  {
    name: "DELETE /api/ebay/listings/[listingId]",
    invoke: () =>
      listingDELETE(
        new Request(`http://localhost/api/ebay/listings/${LISTING_ID}`, {
          method: "DELETE",
        }),
        listingContext(),
      ),
    blockedSpies: [mocks.resolveEbayListingConfig, mocks.endEbayListing],
  },
  {
    name: "POST /api/ebay/listings/[listingId]/ai-edit",
    invoke: () => aiEditPOST(makeRequest({}), listingContext()),
    blockedSpies: [
      mocks.resolveEbayListingConfig,
      mocks.getEbayListingDetail,
      mocks.resolveListingRevisionProvider,
      mocks.generateEbayListingEditDraft,
    ],
  },
];

describe("seller-owner authorization on seller-scoped routes", () => {
  for (const routeCase of sellerRouteCases) {
    describe(routeCase.name, () => {
      it("requires a server-verified user before seller authorization", async () => {
        process.env.EBAY_SELLER_USER_IDS = OWNER_ID;
        mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());

        const res = await routeCase.invoke();
        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe("UNAUTHORIZED");
        for (const spy of routeCase.blockedSpies) expect(spy).not.toHaveBeenCalled();
      });

      it("fails closed with 503 when EBAY_SELLER_USER_IDS is missing", async () => {
        const res = await routeCase.invoke();
        expect(res.status).toBe(503);
        const body = await res.json();
        expect(body.error.code).toBe("PROVIDER_NOT_CONFIGURED");
        expect(body.error.message).toContain("EBAY_SELLER_USER_IDS");
        for (const spy of routeCase.blockedSpies) expect(spy).not.toHaveBeenCalled();
      });

      it("returns 403 for an authenticated user who is not on the allowlist", async () => {
        process.env.EBAY_SELLER_USER_IDS = OWNER_ID;
        mocks.requireServerUser.mockImplementation(async () => ({
          supabase: makeSupabase(),
          user: { id: OTHER_ID },
        }));

        const res = await routeCase.invoke();
        expect(res.status).toBe(403);
        const body = await res.json();
        expect(body.error.code).toBe("FORBIDDEN");
        expect(body.error.message).not.toContain(OWNER_ID);
        for (const spy of routeCase.blockedSpies) expect(spy).not.toHaveBeenCalled();
      });

      it("allows an allowlisted seller user", async () => {
        process.env.EBAY_SELLER_USER_IDS = `teammate-id, ${OWNER_ID} `;

        const res = await routeCase.invoke();
        expect(res.status).toBe(200);
      });
    });
  }
});

describe("POST /api/marketplace/publish server-side persistence", () => {
  beforeEach(() => {
    process.env.EBAY_SELLER_USER_IDS = OWNER_ID;
  });

  it("persists publication, listing state, price, and listed status before returning", async () => {
    const item = sampleItem();
    currentItem = item;
    const draftListing = {
      ...item.listing!,
      categoryId: "15230",
      status: "draft" as const,
    };
    const updatedItem = {
      ...item,
      listing: { ...draftListing, status: "ready" as const },
      listingPriceCents: draftListing.priceCents,
      publication: livePublication,
      status: "listed" as const,
    };
    mocks.inventoryUpdate.mockResolvedValueOnce(updatedItem);

    const res = await publishPOST(
      makeRequest({ itemId: item.id, listing: draftListing }),
    );
    expect(res.status).toBe(200);

    expect(mocks.photoListByItem).toHaveBeenCalledWith(OWNER_ID, item.id);
    expect(mocks.adapterPublish).toHaveBeenCalledWith({
      item: { ...item, listing: draftListing },
      listing: draftListing,
      imageUrls: [],
    });
    expect(mocks.inventoryUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.inventoryUpdate).toHaveBeenCalledWith(OWNER_ID, item.id, {
      publication: livePublication,
      listing: { ...draftListing, status: "ready" },
      listingPriceCents: draftListing.priceCents,
      status: "listed",
    });
    expect(mocks.adapterPublish.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.inventoryUpdate.mock.invocationCallOrder[0],
    );
    expect(await res.json()).toEqual({ publication: livePublication, item: updatedItem });
  });

  it.each(["sold", "archived"] as const)(
    "persists the publication without changing a locked %s status",
    async (lockedStatus) => {
      currentItem = sampleItem({ status: lockedStatus });

      const res = await publishPOST(makeRequest(publishBody()));
      expect(res.status).toBe(200);
      expect(mocks.inventoryUpdate).toHaveBeenCalledWith(
        OWNER_ID,
        currentItem.id,
        expect.objectContaining({
          publication: livePublication,
          status: lockedStatus,
        }),
      );
    },
  );

  it("marks the item demo_listed for demo adapter publications", async () => {
    const demoPublication: MarketplacePublication = {
      ...livePublication,
      mode: "demo",
      status: "demo_only",
      externalId: "DEMO-CAMERA-1",
      listingUrl: null,
      message: "Demo only — nothing was sent to eBay.",
    };
    mocks.adapterPublish.mockResolvedValueOnce(demoPublication);

    const res = await publishPOST(makeRequest(publishBody()));
    expect(res.status).toBe(200);
    expect(mocks.inventoryUpdate).toHaveBeenCalledWith(
      OWNER_ID,
      currentItem.id,
      expect.objectContaining({ publication: demoPublication, status: "demo_listed" }),
    );
  });

  it("returns a safe 500 when persistence fails, and a retry persists the recovered publication", async () => {
    const item = sampleItem();
    currentItem = item;
    let savedItem = item;
    mocks.inventoryGet.mockImplementation(async () => savedItem);
    mocks.inventoryUpdate.mockImplementationOnce(async () => {
      throw new Error("database unavailable: internal details");
    });
    mocks.inventoryUpdate.mockImplementation(
      async (_userId: string, _id: string, patch: Partial<InventoryItem>) => {
        savedItem = { ...savedItem, ...patch };
        return savedItem;
      },
    );
    const recoveredPublication: MarketplacePublication = {
      ...livePublication,
      message: `Recovered existing eBay sandbox listing ${livePublication.externalId} for SKU ${item.sku} instead of creating a duplicate.`,
    };

    const firstRes = await publishPOST(makeRequest(publishBody(item)));
    expect(firstRes.status).toBe(500);
    expect(await firstRes.json()).toEqual({
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Please try again.",
      },
    });
    expect(savedItem.publication).toBeNull();
    expect(savedItem.status).toBe(item.status);
    expect(mocks.adapterPublish).toHaveBeenCalledTimes(1);

    mocks.adapterPublish.mockResolvedValueOnce(recoveredPublication);
    const retryRes = await publishPOST(makeRequest(publishBody(item)));
    expect(retryRes.status).toBe(200);
    expect((await retryRes.json()).publication).toEqual(recoveredPublication);
    expect(savedItem.publication).toEqual(recoveredPublication);
    expect(savedItem.status).toBe("listed");
  });

  it("returns 404 without publishing when the item is not found", async () => {
    mocks.inventoryGet.mockResolvedValueOnce(null);

    const res = await publishPOST(makeRequest(publishBody()));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NOT_FOUND");
    expect(mocks.adapterPublish).not.toHaveBeenCalled();
    expect(mocks.inventoryUpdate).not.toHaveBeenCalled();
  });
});
