import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleItem, SAMPLE_ITEM_IDS, type SampleSeed } from "./helpers/sample-item";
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
const mocks = vi.hoisted(() => ({
  requireServerUser: vi.fn(),
  inventoryGet: vi.fn(),
  inventoryList: vi.fn(),
  inventoryUpdate: vi.fn(),
  photoListByItem: vi.fn(),
  createSignedUrls: vi.fn(),
  claimItemForPublish: vi.fn(),
  releasePublishClaim: vi.fn(),
  resolveMarketplaceAdapterForUser: vi.fn(),
  adapterPublish: vi.fn(),
  resolveEbaySellerConfigForUser: vi.fn(),
  listAllActiveListings: vi.fn(),
  getEbayListingDetail: vi.fn(),
  reviseEbayListing: vi.fn(),
  endEbayListing: vi.fn(),
  resolveListingRevisionProvider: vi.fn(),
  resolveResearchProvider: vi.fn(),
  generateEbayListingEditDraft: vi.fn(),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => undefined),
}));
vi.mock("@/lib/supabase/server", () => ({ requireServerUser: mocks.requireServerUser }));
vi.mock("@/features/inventory/supabase-repository", () => ({
  SupabaseInventoryRepository: class {
    get = mocks.inventoryGet;
    list = mocks.inventoryList;
    update = mocks.inventoryUpdate;
  },
}));
vi.mock("@/features/photos/supabase-repository", () => ({
  SupabasePhotoRepository: class {
    listByItem = mocks.photoListByItem;
  },
}));
vi.mock("@/server/ebay/publish-claim", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/ebay/publish-claim")>()),
  claimItemForPublish: mocks.claimItemForPublish,
  releasePublishClaim: mocks.releasePublishClaim,
}));
vi.mock("@/server/providers", () => ({
  resolveMarketplaceAdapterForUser: mocks.resolveMarketplaceAdapterForUser,
  resolveEbaySellerConfigForUser: mocks.resolveEbaySellerConfigForUser,
  resolveListingRevisionProvider: mocks.resolveListingRevisionProvider,
  resolveResearchProvider: mocks.resolveResearchProvider,
}));
vi.mock("@/server/ebay/listing-service", () => ({
  listAllActiveListings: mocks.listAllActiveListings,
  getEbayListingDetail: mocks.getEbayListingDetail,
  reviseEbayListing: mocks.reviseEbayListing,
  endEbayListing: mocks.endEbayListing,
}));
vi.mock("@/server/ebay/ai-edit-service", () => ({
  generateEbayListingEditDraft: mocks.generateEbayListingEditDraft,
}));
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
const OWNER_ID = "seller-owner-user";
const LISTING_ID = "1234567890";
const NOW = new Date("2026-12-18T12:00:00.000Z");
const CAMERA_SEED: SampleSeed = {
  key: "camera",
  id: SAMPLE_ITEM_IDS.camera,
  slug: "camera",
  hint: "Nikon FG-20 35mm film camera",
  costBasisCents: 6500,
  status: "ready",
  daysAgo: 1,
};
const listingDetail = { id: LISTING_ID, title: "Test listing" };
const livePublication: MarketplacePublication = {
  marketplace: "ebay",
  status: "published",
  externalId: "1234567890123",
  listingUrl: "https://sandbox.ebay.com/itm/1234567890123",
  publishedAt: NOW.toISOString(),
  message: "Published to eBay sandbox.",
  error: null,
};
let currentItem: InventoryItem;
function sampleItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  const base = buildSampleItem(CAMERA_SEED, OWNER_ID, NOW);
  return {
    ...base,
    listing: { ...base.listing!, categoryId: "15230", status: "ready", source: "manual" },
    ...overrides,
  };
}
function makeRequest(body?: unknown, method = "POST"): Request {
  return new Request("http://localhost/api/test", {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const publishBody = (item: InventoryItem = currentItem) => ({
  itemId: item.id,
  listing: item.listing!,
});
const publish = (item: InventoryItem = currentItem) =>
  publishPOST(makeRequest(publishBody(item)));
const listingContext = () => ({ params: Promise.resolve({ listingId: LISTING_ID }) });
const detailRequest = (init?: RequestInit) =>
  new Request(`http://localhost/api/ebay/listings/${LISTING_ID}`, init);
async function errorOf(promise: Promise<Response>) {
  const response = await promise;
  return [response.status, (await response.json()).error.code] as const;
}
async function expectError(promise: Promise<Response>, status: number, code: string) {
  expect(await errorOf(promise)).toEqual([status, code]);
}
beforeEach(() => {
  vi.resetAllMocks();
  currentItem = sampleItem();
  mocks.requireServerUser.mockImplementation(async () => ({
    supabase: { storage: { from: () => ({ createSignedUrls: mocks.createSignedUrls }) } },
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
  mocks.claimItemForPublish.mockResolvedValue(true);
  mocks.adapterPublish.mockResolvedValue(livePublication);
  mocks.resolveMarketplaceAdapterForUser.mockResolvedValue({
    publish: mocks.adapterPublish,
  });
  mocks.resolveEbaySellerConfigForUser.mockResolvedValue({ environment: "sandbox" });
  mocks.listAllActiveListings.mockResolvedValue({ listings: [listingDetail], total: 1 });
  mocks.getEbayListingDetail.mockResolvedValue(listingDetail);
  mocks.reviseEbayListing.mockResolvedValue({ ...listingDetail, title: "Revised" });
  mocks.endEbayListing.mockResolvedValue({
    listingId: LISTING_ID,
    endedAt: NOW.toISOString(),
    message: "Ended.",
  });
  mocks.resolveListingRevisionProvider.mockReturnValue({ id: "opencode" });
  mocks.resolveResearchProvider.mockReturnValue({ id: "ebay_browse" });
  mocks.generateEbayListingEditDraft.mockResolvedValue({ listingId: LISTING_ID });
});
const configResolver = mocks.resolveEbaySellerConfigForUser;
const sellerRoutes = [
  [
    "publish",
    () => publish(),
    mocks.resolveMarketplaceAdapterForUser,
    mocks.adapterPublish,
  ],
  ["listings", () => listingsGET(), configResolver, mocks.listAllActiveListings],
  [
    "detail GET",
    () => listingDetailGET(detailRequest(), listingContext()),
    configResolver,
    mocks.getEbayListingDetail,
  ],
  [
    "detail PATCH",
    () =>
      listingPATCH(
        makeRequest({ patch: { title: "Updated" } }, "PATCH"),
        listingContext(),
      ),
    configResolver,
    mocks.reviseEbayListing,
  ],
  [
    "detail DELETE",
    () => listingDELETE(detailRequest({ method: "DELETE" }), listingContext()),
    configResolver,
    mocks.endEbayListing,
  ],
  [
    "ai-edit",
    () => aiEditPOST(makeRequest({}), listingContext()),
    configResolver,
    mocks.getEbayListingDetail,
  ],
] as const;
describe("seller-scoped route auth and resolution", () => {
  for (const [name, invoke, resolver, action] of sellerRoutes) {
    it(`${name} enforces auth and per-user seller resolution`, async () => {
      mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
      await expectError(invoke(), 401, "UNAUTHORIZED");
      expect(resolver).not.toHaveBeenCalled();
      for (const [error, status, code] of [
        [
          new ProviderNotConfiguredError("Live eBay selling is not configured."),
          503,
          "PROVIDER_NOT_CONFIGURED",
        ],
        [new EbayNotConnectedError(), 409, "EBAY_NOT_CONNECTED"],
        [new EbayReconnectRequiredError(), 409, "EBAY_RECONNECT_REQUIRED"],
      ] as const) {
        resolver.mockRejectedValueOnce(error);
        await expectError(invoke(), status, code);
        expect(action).not.toHaveBeenCalled();
      }
      resolver.mockClear();
      expect((await invoke()).status).toBe(200);
      expect(resolver).toHaveBeenCalledTimes(1);
      const [supabase, user] = resolver.mock.calls[0]!;
      expect(supabase).toBeTruthy();
      expect(user).toMatchObject({ id: OWNER_ID });
    });
  }
});
describe("POST /api/marketplace/publish persistence", () => {
  it("persists publication, listing state, price, and status before returning", async () => {
    const item = currentItem;
    const draftListing = { ...item.listing!, status: "draft" as const };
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
    expect(mocks.adapterPublish).toHaveBeenCalledWith({
      item: { ...item, listing: draftListing },
      listing: draftListing,
      imageUrls: [],
    });
    expect(mocks.inventoryUpdate).toHaveBeenCalledWith(OWNER_ID, item.id, {
      publication: livePublication,
      listing: { ...draftListing, status: "ready" },
      listingPriceCents: draftListing.priceCents,
      status: "listed",
    });
    expect(await res.json()).toEqual({ publication: livePublication, item: updatedItem });
    for (const status of ["sold", "archived"] as const) {
      currentItem = sampleItem({ status });
      expect((await publish()).status).toBe(200);
      expect(mocks.inventoryUpdate).toHaveBeenLastCalledWith(
        OWNER_ID,
        currentItem.id,
        expect.objectContaining({ publication: livePublication, status }),
      );
    }
  });
  it("returns 404 when missing and persisted state for a recorded publication", async () => {
    mocks.inventoryGet.mockResolvedValueOnce(null);
    await expectError(publish(), 404, "NOT_FOUND");
    expect(mocks.adapterPublish).not.toHaveBeenCalled();
    currentItem = sampleItem({ publication: livePublication, status: "listed" });
    const recorded = await publish();
    expect(recorded.status).toBe(200);
    expect(await recorded.json()).toEqual({
      publication: livePublication,
      item: currentItem,
      alreadyPublished: true,
    });
    expect(mocks.adapterPublish).not.toHaveBeenCalled();
    expect(mocks.inventoryUpdate).not.toHaveBeenCalled();
  });
  it("blocks active claims, reclaims expired claims, and rejects lost claim races", async () => {
    const claim = (offsetMs: number): MarketplacePublication => ({
      ...livePublication,
      status: "publishing",
      publishClaim: {
        id: "claim-1",
        claimedAt: new Date(Date.now() + offsetMs).toISOString(),
        expiresAt: new Date(Date.now() + offsetMs + 60_000).toISOString(),
      },
    });
    currentItem = sampleItem({ publication: claim(0) });
    await expectError(publish(), 409, "EBAY_PUBLISH_IN_PROGRESS");
    expect(mocks.claimItemForPublish).not.toHaveBeenCalled();
    currentItem = sampleItem({ publication: claim(-120_000) });
    expect((await publish()).status).toBe(200);
    expect(mocks.adapterPublish).toHaveBeenCalledTimes(1);
    currentItem = sampleItem();
    mocks.claimItemForPublish.mockResolvedValueOnce(false);
    await expectError(publish(), 409, "EBAY_PUBLISH_IN_PROGRESS");
    expect(mocks.releasePublishClaim).not.toHaveBeenCalled();
    expect(mocks.adapterPublish).toHaveBeenCalledTimes(1);
  });
  it("releases the claim after adapter or persistence failure so retry recovers", async () => {
    const item = currentItem;
    mocks.adapterPublish.mockRejectedValueOnce(
      new ProviderRequestError("eBay inventory item failed (500): temporary", 502),
    );
    const failed = await publish(item);
    expect(failed.status).toBe(502);
    expect(mocks.releasePublishClaim).toHaveBeenCalledWith(
      expect.anything(),
      OWNER_ID,
      item.id,
      expect.objectContaining({ status: "publishing" }),
      null,
    );
    expect(mocks.inventoryUpdate).not.toHaveBeenCalled();
    expect((await publish(item)).status).toBe(200);
    mocks.inventoryUpdate.mockRejectedValueOnce(
      new Error("database unavailable: secret"),
    );
    await expectError(publish(item), 500, "INTERNAL_ERROR");
    expect(mocks.releasePublishClaim).toHaveBeenCalledTimes(2);
  });
  it("uses a short signed URL TTL and never returns signed URLs after failure", async () => {
    const item = currentItem;
    const url = "https://storage.example/secret-token";
    const photo = {
      role: "original",
      sortOrder: 0,
      createdAt: NOW.toISOString(),
      storagePath: `${OWNER_ID}/${item.id}/camera.jpg`,
    } as PhotoRecord;
    mocks.photoListByItem.mockResolvedValueOnce([photo]);
    mocks.createSignedUrls.mockResolvedValueOnce({
      data: [{ path: photo.storagePath, signedUrl: url }],
      error: null,
    });
    mocks.adapterPublish.mockRejectedValueOnce(
      new ProviderRequestError("eBay inventory item failed (500): temporary", 502),
    );
    const res = await publish(item);
    expect(res.status).toBe(502);
    expect(mocks.createSignedUrls).toHaveBeenCalledWith(
      [photo.storagePath],
      SIGNED_URL_TTL_SECONDS,
    );
    expect(mocks.adapterPublish.mock.calls[0]?.[0]?.imageUrls).toEqual([url]);
    expect(JSON.stringify(await res.json())).not.toContain("secret-token");
    expect(mocks.inventoryUpdate).not.toHaveBeenCalled();
  });
});
describe("listing lifecycle publish -> end -> republish", () => {
  it("reconciles inventory on end and allows intentional republish", async () => {
    let saved = sampleItem();
    const first: MarketplacePublication = { ...livePublication, externalId: LISTING_ID };
    mocks.adapterPublish
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({ ...first, externalId: "1234567891" });
    mocks.inventoryGet.mockImplementation(async () => saved);
    mocks.inventoryList.mockImplementation(async () => [saved]);
    mocks.inventoryUpdate.mockImplementation(
      async (_userId: string, _id: string, patch: Partial<InventoryItem>) => {
        saved = { ...saved, ...patch };
        return saved;
      },
    );
    expect((await publish(saved)).status).toBe(200);
    const ended = await listingDELETE(
      detailRequest({ method: "DELETE" }),
      listingContext(),
    );
    expect(ended.status).toBe(200);
    expect((await ended.json()).reconciledItemIds).toEqual([saved.id]);
    expect(saved.status).toBe("ready");
    expect(saved.publication).toMatchObject({ status: "ended", externalId: LISTING_ID });
    expect((await publish(saved)).status).toBe(200);
    expect(mocks.adapterPublish).toHaveBeenCalledTimes(2);
    expect(saved.publication).toMatchObject({
      status: "published",
      externalId: "1234567891",
    });
  });
});
