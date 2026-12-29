import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleItem, SAMPLE_ITEM_IDS, type SampleSeed } from "./helpers/sample-item";
import type { EbayListingDetail } from "@/features/ebay/types";
import type { InventoryItem } from "@/features/inventory/types";
import type { MarketplacePublication } from "@/features/listings/types";
import type { PhotoRecord } from "@/features/photos/types";
import {
  EbayNotConnectedError,
  EbayReconnectRequiredError,
  ProviderNotConfiguredError,
  ProviderRequestError,
  UnauthorizedError,
} from "@/lib/errors";
import {
  POST as publishPOST,
  SIGNED_URL_TTL_SECONDS,
} from "@/app/api/marketplace/publish/route";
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
  inventoryList: vi.fn(),
  inventoryUpdate: vi.fn(),
  photoListByItem: vi.fn(),
  createSignedUrls: vi.fn(),
  resolveMarketplaceAdapterForUser: vi.fn(),
  adapterPublish: vi.fn(),
  resolveEbaySellerConfigForUser: vi.fn(),
  markEbayReconnectRequiredIfNeeded: vi.fn(),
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
    list(...args: unknown[]) {
      return mocks.inventoryList(...args);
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
  resolveMarketplaceAdapterForUser: (...args: unknown[]) =>
    mocks.resolveMarketplaceAdapterForUser(...args),
  resolveEbaySellerConfigForUser: (...args: unknown[]) =>
    mocks.resolveEbaySellerConfigForUser(...args),
  markEbayReconnectRequiredIfNeeded: (...args: unknown[]) =>
    mocks.markEbayReconnectRequiredIfNeeded(...args),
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
const LISTING_ID = "1234567890";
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

const livePublication: MarketplacePublication = {
  marketplace: "ebay",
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
    listing: {
      ...base.listing!,
      categoryId: "15230",
      status: "ready",
      source: "manual",
    },
    ...overrides,
  };
}

type FakeDbState = {
  id: string;
  userId: string;
  publication: MarketplacePublication | null;
};

let fakeDb: FakeDbState;

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

class FakeItemsQuery implements PromiseLike<{ data: unknown; error: null }> {
  private patch: Record<string, unknown> | null = null;
  private filters: Array<{ kind: "eq" | "is"; column: string; value: unknown }> = [];
  private selecting = false;

  constructor(private readonly table: string) {}

  update(patch: Record<string, unknown>) {
    this.patch = patch;
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push({ kind: "eq", column, value });
    return this;
  }

  is(column: string, value: unknown) {
    this.filters.push({ kind: "is", column, value });
    return this;
  }

  select(_columns?: string) {
    this.selecting = true;
    return this;
  }

  private execute(): { matched: boolean; id: string } {
    if (this.table !== "items" || !this.patch) return { matched: false, id: "" };
    let matched = true;
    for (const filter of this.filters) {
      if (filter.column === "id") {
        matched &&= filter.value === fakeDb.id;
      } else if (filter.column === "user_id") {
        matched &&= filter.value === fakeDb.userId;
      } else if (filter.column === "publication") {
        if (filter.kind === "is" && filter.value === null) {
          matched &&= fakeDb.publication === null;
        } else {
          matched &&= sameJson(fakeDb.publication, filter.value);
        }
      }
    }
    if (matched) {
      if ("publication" in this.patch) {
        fakeDb.publication = this.patch.publication as MarketplacePublication | null;
      }
    }
    return { matched, id: fakeDb.id };
  }

  async maybeSingle(): Promise<{ data: { id: string } | null; error: null }> {
    const result = this.execute();
    return {
      data: result.matched && this.selecting ? { id: result.id } : null,
      error: null,
    };
  }

  then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
    onfulfilled?:
      | ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    this.execute();
    return Promise.resolve({ data: null, error: null }).then(onfulfilled, onrejected);
  }
}

function makeSupabase() {
  return {
    from: vi.fn((table: string) => new FakeItemsQuery(table)),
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

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "test");

  currentItem = sampleItem();
  fakeDb = { id: currentItem.id, userId: OWNER_ID, publication: currentItem.publication };
  mocks.requireServerUser.mockImplementation(async () => ({
    supabase: makeSupabase(),
    user: { id: OWNER_ID },
  }));
  mocks.inventoryGet.mockImplementation(async () => currentItem);
  mocks.inventoryList.mockResolvedValue([]);
  mocks.inventoryUpdate.mockImplementation(
    async (_userId: string, _id: string, patch: Partial<InventoryItem>) => ({
      ...currentItem,
      ...patch,
    }),
  );
  mocks.photoListByItem.mockResolvedValue([]);
  mocks.createSignedUrls.mockResolvedValue({ data: [], error: null });
  mocks.adapterPublish.mockResolvedValue(livePublication);
  mocks.resolveMarketplaceAdapterForUser.mockResolvedValue({
    id: "ebay",
    label: "eBay Sell API",
    configured: true,
    publish: mocks.adapterPublish,
  });
  mocks.resolveEbaySellerConfigForUser.mockResolvedValue({
    config: {
      environment: "sandbox",
      marketplaceId: "EBAY_US",
    },
    connection: null,
    source: "connection",
  });
  mocks.markEbayReconnectRequiredIfNeeded.mockResolvedValue(undefined);
  mocks.listAllActiveListings.mockResolvedValue({ listings: [listingDetail], total: 1 });
  mocks.getEbayListingDetail.mockResolvedValue(listingDetail);
  mocks.reviseEbayListing.mockResolvedValue({ ...listingDetail, title: "Revised title" });
  mocks.endEbayListing.mockResolvedValue({
    listingId: LISTING_ID,
    endedAt: NOW.toISOString(),
    message: `Ended eBay listing ${LISTING_ID}.`,
  });
  mocks.resolveListingRevisionProvider.mockReturnValue({
    id: "opencode",
    label: "OpenCode Console listing refresh",
  });
  mocks.resolveResearchProvider.mockReturnValue({
    id: "ebay_browse",
    label: "eBay Browse API",
  });
  mocks.generateEbayListingEditDraft.mockResolvedValue({ listingId: LISTING_ID });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const sellerRouteCases = [
  {
    name: "POST /api/marketplace/publish",
    invoke: () => publishPOST(makeRequest(publishBody())),
    resolverMock: mocks.resolveMarketplaceAdapterForUser,
    actionMock: mocks.adapterPublish,
    blockedSpies: [
      mocks.resolveMarketplaceAdapterForUser,
      mocks.inventoryGet,
      mocks.adapterPublish,
      mocks.inventoryUpdate,
    ],
  },
  {
    name: "GET /api/ebay/listings",
    invoke: () => listingsGET(),
    resolverMock: mocks.resolveEbaySellerConfigForUser,
    actionMock: mocks.listAllActiveListings,
    blockedSpies: [mocks.resolveEbaySellerConfigForUser, mocks.listAllActiveListings],
  },
  {
    name: "GET /api/ebay/listings/[listingId]",
    invoke: () =>
      listingDetailGET(
        new Request(`http://localhost/api/ebay/listings/${LISTING_ID}`),
        listingContext(),
      ),
    resolverMock: mocks.resolveEbaySellerConfigForUser,
    actionMock: mocks.getEbayListingDetail,
    blockedSpies: [mocks.resolveEbaySellerConfigForUser, mocks.getEbayListingDetail],
  },
  {
    name: "PATCH /api/ebay/listings/[listingId]",
    invoke: () =>
      listingPATCH(
        makeRequest({ patch: { title: "Updated title" } }, "PATCH"),
        listingContext(),
      ),
    resolverMock: mocks.resolveEbaySellerConfigForUser,
    actionMock: mocks.reviseEbayListing,
    blockedSpies: [mocks.resolveEbaySellerConfigForUser, mocks.reviseEbayListing],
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
    resolverMock: mocks.resolveEbaySellerConfigForUser,
    actionMock: mocks.endEbayListing,
    blockedSpies: [mocks.resolveEbaySellerConfigForUser, mocks.endEbayListing],
  },
  {
    name: "POST /api/ebay/listings/[listingId]/ai-edit",
    invoke: () => aiEditPOST(makeRequest({}), listingContext()),
    resolverMock: mocks.resolveEbaySellerConfigForUser,
    actionMock: mocks.getEbayListingDetail,
    blockedSpies: [
      mocks.resolveEbaySellerConfigForUser,
      mocks.getEbayListingDetail,
      mocks.resolveListingRevisionProvider,
      mocks.generateEbayListingEditDraft,
    ],
  },
];

describe("per-user eBay seller resolution on seller-scoped routes", () => {
  for (const routeCase of sellerRouteCases) {
    describe(routeCase.name, () => {
      it("requires a server-verified user before resolving the seller account", async () => {
        mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());

        const res = await routeCase.invoke();
        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe("UNAUTHORIZED");
        for (const spy of routeCase.blockedSpies) expect(spy).not.toHaveBeenCalled();
      });

      it("fails closed with 503 when eBay app configuration is missing", async () => {
        routeCase.resolverMock.mockRejectedValueOnce(
          new ProviderNotConfiguredError(
            "Live eBay selling is not configured. Add EBAY_SANDBOX_CLIENT_ID.",
          ),
        );

        const res = await routeCase.invoke();
        expect(res.status).toBe(503);
        const body = await res.json();
        expect(body.error.code).toBe("PROVIDER_NOT_CONFIGURED");
        for (const spy of routeCase.blockedSpies) {
          if (spy === routeCase.resolverMock) continue;
          expect(spy).not.toHaveBeenCalled();
        }
        expect(routeCase.resolverMock).toHaveBeenCalledTimes(1);
      });

      it("returns 409 EBAY_NOT_CONNECTED when the user has no connected seller account", async () => {
        routeCase.resolverMock.mockRejectedValueOnce(new EbayNotConnectedError());

        const res = await routeCase.invoke();
        expect(res.status).toBe(409);
        const body = await res.json();
        expect(body.error.code).toBe("EBAY_NOT_CONNECTED");
        expect(body.error.message).toBe("Connect an eBay seller account to continue.");
        for (const spy of routeCase.blockedSpies) {
          if (spy === routeCase.resolverMock) continue;
          expect(spy).not.toHaveBeenCalled();
        }
      });

      it("resolves the seller account for the authenticated user", async () => {
        const res = await routeCase.invoke();
        expect(res.status).toBe(200);
        expect(routeCase.resolverMock).toHaveBeenCalledTimes(1);
        const [passedSupabase, passedUser] = routeCase.resolverMock.mock.calls[0]!;
        expect(passedSupabase).toBeTruthy();
        expect(passedUser).toMatchObject({ id: OWNER_ID });
      });

      it("marks the connection reconnect-required when a live eBay call rejects the grant", async () => {
        const reconnectError = new EbayReconnectRequiredError();
        routeCase.actionMock.mockRejectedValueOnce(reconnectError);

        const res = await routeCase.invoke();
        expect(res.status).toBe(409);
        expect((await res.json()).error.code).toBe("EBAY_RECONNECT_REQUIRED");
        expect(mocks.markEbayReconnectRequiredIfNeeded).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ id: OWNER_ID }),
          reconnectError,
        );
      });
    });
  }
});

describe("POST /api/marketplace/publish server-side persistence", () => {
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

  it("returns authoritative persisted state instead of a stuck 409 for a recorded live publication", async () => {
    currentItem = sampleItem({ publication: livePublication, status: "listed" });
    fakeDb = { id: currentItem.id, userId: OWNER_ID, publication: livePublication };

    const res = await publishPOST(makeRequest(publishBody()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      publication: livePublication,
      item: currentItem,
      alreadyPublished: true,
    });
    expect(mocks.adapterPublish).not.toHaveBeenCalled();
    expect(mocks.inventoryUpdate).not.toHaveBeenCalled();
  });

  it("returns 409 in-progress while an active publish claim is held", async () => {
    const claimNow = Date.now();
    const activeClaim: MarketplacePublication = {
      ...livePublication,
      status: "publishing",
      externalId: null,
      listingUrl: null,
      publishClaim: {
        id: "claim-1",
        claimedAt: new Date(claimNow).toISOString(),
        expiresAt: new Date(claimNow + 60_000).toISOString(),
      },
    };
    currentItem = sampleItem({ publication: activeClaim });
    fakeDb = { id: currentItem.id, userId: OWNER_ID, publication: activeClaim };

    const res = await publishPOST(makeRequest(publishBody()));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("EBAY_PUBLISH_IN_PROGRESS");
    expect(mocks.adapterPublish).not.toHaveBeenCalled();
  });

  it("reclaims an expired publish claim lease", async () => {
    const claimNow = Date.now();
    const expiredClaim: MarketplacePublication = {
      ...livePublication,
      status: "publishing",
      externalId: null,
      listingUrl: null,
      publishClaim: {
        id: "claim-old",
        claimedAt: new Date(claimNow - 120_000).toISOString(),
        expiresAt: new Date(claimNow - 60_000).toISOString(),
      },
    };
    currentItem = sampleItem({ publication: expiredClaim });
    fakeDb = { id: currentItem.id, userId: OWNER_ID, publication: expiredClaim };

    const res = await publishPOST(makeRequest(publishBody()));
    expect(res.status).toBe(200);
    expect(mocks.adapterPublish).toHaveBeenCalledTimes(1);
  });

  it("allows only one concurrent publish request to reach the adapter", async () => {
    const item = sampleItem();
    currentItem = item;
    fakeDb = { id: item.id, userId: OWNER_ID, publication: null };
    let releaseAdapter!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseAdapter = resolve;
    });
    let markAdapterStarted!: () => void;
    const adapterStarted = new Promise<void>((resolve) => {
      markAdapterStarted = resolve;
    });
    mocks.adapterPublish.mockImplementation(async () => {
      markAdapterStarted();
      await gate;
      return livePublication;
    });

    const first = publishPOST(makeRequest(publishBody(item)));
    await adapterStarted;
    const secondRes = await publishPOST(makeRequest(publishBody(item)));
    expect(secondRes.status).toBe(409);
    expect((await secondRes.json()).error.code).toBe("EBAY_PUBLISH_IN_PROGRESS");
    expect(mocks.adapterPublish).toHaveBeenCalledTimes(1);

    releaseAdapter();
    const firstRes = await first;
    expect(firstRes.status).toBe(200);
    expect(mocks.adapterPublish).toHaveBeenCalledTimes(1);
  });

  it("releases the publish claim after a pre-publish adapter failure so a retry succeeds", async () => {
    const item = sampleItem();
    currentItem = item;
    fakeDb = { id: item.id, userId: OWNER_ID, publication: null };
    mocks.adapterPublish.mockRejectedValueOnce(
      new ProviderRequestError("eBay inventory item failed (500): temporary", 502),
    );

    const failed = await publishPOST(makeRequest(publishBody(item)));
    expect(failed.status).toBe(502);
    expect(fakeDb.publication).toBeNull();
    expect(mocks.inventoryUpdate).not.toHaveBeenCalled();

    const retry = await publishPOST(makeRequest(publishBody(item)));
    expect(retry.status).toBe(200);
    expect(mocks.adapterPublish).toHaveBeenCalledTimes(2);
  });

  it("uses a short signed URL TTL and never returns signed URLs after a failed publish", async () => {
    const item = sampleItem();
    currentItem = item;
    fakeDb = { id: item.id, userId: OWNER_ID, publication: null };
    const photo: PhotoRecord = {
      id: "photo-1",
      itemId: item.id,
      userId: OWNER_ID,
      parentId: null,
      role: "original",
      fileName: "camera.jpg",
      sortOrder: 0,
      createdAt: NOW.toISOString(),
      storagePath: `${OWNER_ID}/${item.id}/camera.jpg`,
    };
    mocks.photoListByItem.mockResolvedValueOnce([photo]);
    mocks.createSignedUrls.mockResolvedValueOnce({
      data: [
        {
          path: photo.storagePath,
          signedUrl: "https://storage.example/signed/secret-token-url",
        },
      ],
      error: null,
    });
    mocks.adapterPublish.mockRejectedValueOnce(
      new ProviderRequestError("eBay inventory item failed (500): temporary", 502),
    );

    const res = await publishPOST(makeRequest(publishBody(item)));
    expect(res.status).toBe(502);
    expect(mocks.createSignedUrls).toHaveBeenCalledWith(
      [photo.storagePath],
      SIGNED_URL_TTL_SECONDS,
    );
    expect(SIGNED_URL_TTL_SECONDS).toBeLessThanOrEqual(15 * 60);
    expect(mocks.adapterPublish.mock.calls[0]?.[0]?.imageUrls).toEqual([
      "https://storage.example/signed/secret-token-url",
    ]);
    expect(JSON.stringify(await res.json())).not.toContain("secret-token-url");
    expect(mocks.inventoryUpdate).not.toHaveBeenCalled();
    expect(fakeDb.publication).toBeNull();
  });
});

describe("listing lifecycle: publish -> end -> republish reconciliation", () => {
  it("reconciles inventory on end and allows intentional republish", async () => {
    let saved = sampleItem();
    const listingId = "1234567890";
    const firstPublication: MarketplacePublication = {
      ...livePublication,
      externalId: listingId,
      listingUrl: `https://sandbox.ebay.com/itm/${listingId}`,
    };
    const secondPublication: MarketplacePublication = {
      ...firstPublication,
      externalId: "1234567891",
      publishedAt: new Date(NOW.getTime() + 60_000).toISOString(),
      message: "Published again.",
    };
    currentItem = saved;
    fakeDb = { id: saved.id, userId: OWNER_ID, publication: null };
    mocks.inventoryGet.mockImplementation(async () => saved);
    mocks.inventoryList.mockImplementation(async () => [saved]);
    mocks.inventoryUpdate.mockImplementation(
      async (_userId: string, _id: string, patch: Partial<InventoryItem>) => {
        saved = { ...saved, ...patch };
        if (patch.publication !== undefined) fakeDb.publication = patch.publication;
        return saved;
      },
    );
    mocks.adapterPublish
      .mockResolvedValueOnce(firstPublication)
      .mockResolvedValueOnce(secondPublication);
    mocks.endEbayListing.mockResolvedValueOnce({
      listingId,
      endedAt: NOW.toISOString(),
      message: `Ended eBay listing ${listingId}.`,
    });

    const publishRes = await publishPOST(makeRequest(publishBody(saved)));
    expect(publishRes.status).toBe(200);
    expect(saved.status).toBe("listed");
    expect(saved.publication?.status).toBe("published");

    const endRes = await listingDELETE(
      new Request(`http://localhost/api/ebay/listings/${listingId}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ listingId }) },
    );
    expect(endRes.status).toBe(200);
    const endBody = await endRes.json();
    expect(endBody.reconciledItemIds).toEqual([saved.id]);
    expect(saved.status).toBe("ready");
    expect(saved.publication).toMatchObject({
      status: "ended",
      externalId: listingId,
    });

    const republishRes = await publishPOST(makeRequest(publishBody(saved)));
    expect(republishRes.status).toBe(200);
    expect(mocks.adapterPublish).toHaveBeenCalledTimes(2);
    expect(saved.status).toBe("listed");
    expect(saved.publication?.status).toBe("published");
    expect(saved.publication?.externalId).toBe("1234567891");
  });
});
