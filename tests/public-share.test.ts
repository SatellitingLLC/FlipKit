import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPublicSharePayload,
  normalizePublicShareToken,
  parsePublicSharePlatform,
  parsePublicShareRpcPayload,
  publicSharePhotoUrl,
  type PublicSharePhotoRow,
  type PublicShareRpcPayload,
} from "@/features/public-share/public-share";
import { publicSharePlatforms } from "@/features/public-share/limits";
import { ProviderNotConfiguredError } from "@/lib/errors";

const mocks = vi.hoisted(() => ({
  getPublicSupabaseClient: vi.fn(),
}));

vi.mock("@/lib/supabase/public", () => ({
  getPublicSupabaseClient: (...args: unknown[]) => mocks.getPublicSupabaseClient(...args),
}));

import { GET as shareGET } from "@/app/api/public/share/[token]/[platform]/route";
import { GET as photoGET } from "@/app/api/public/share/[token]/[platform]/photos/[photoId]/route";

const TOKEN = "123e4567-e89b-42d3-a456-426614174000";
const ORIGIN = "https://share.flipkit.test";

const ITEM = {
  title: "Nikon FG-20 film camera with 50mm lens",
  sku: "FK-123E4567",
  brand: "Nikon",
  model: "FG-20",
  category: "Cameras",
  description: "Clean working 35mm film camera.",
  status: "ready",
  conditionGrade: "good",
  conditionScore: 7,
  conditionSummary: "Light cosmetic wear; shutter fires accurately.",
  defects: ["Small scuff on base plate"],
  quantity: 1,
  tags: ["camera", "film", "vintage"],
  listing: null,
  listingPriceCents: 12500,
  currency: "USD",
  createdAt: "2026-12-19T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
};

const PUBLIC_LISTING = {
  generatedAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
  title: "Nikon FG-20 35mm Film Camera with 50mm Lens",
  description: "Clean working 35mm film camera with a fast 50mm lens.",
  categoryPath: "Cameras & Photo > Film Cameras",
  categoryId: "15230",
  conditionGrade: "good",
  conditionDescription: "Light cosmetic wear; fully functional.",
  priceCents: 12500,
  currency: "USD",
  quantity: 1,
  itemSpecifics: [{ name: "Brand", value: "Nikon" }],
  keywords: ["camera", "film"],
  shippingStrategy: "buyer_pays",
  shippingCostCents: 900,
  returns: "30 day returns",
  package: {
    type: "box",
    label: "Small box",
    lengthIn: 8,
    widthIn: 6,
    heightIn: 4,
    weightOz: 32,
  },
  status: "ready",
  disclaimer: null,
};

const RAW_LISTING = {
  ...PUBLIC_LISTING,
  source: "opencode",
  internalProviderPayload: { apiKey: "PROVIDER-SECRET" },
  package: {
    ...PUBLIC_LISTING.package,
    carrierAccountId: "INTERNAL-CARRIER",
  },
  itemSpecifics: [
    { name: "Brand", value: "Nikon", internalNote: "INTERNAL-SPEC-MARKER" },
  ],
};

function makePhoto(
  id: string,
  overrides: Partial<PublicSharePhotoRow> = {},
): PublicSharePhotoRow {
  return {
    id,
    role: "original",
    kind: "user",
    sortOrder: 0,
    ...overrides,
  };
}

function makeStockPhoto(
  id: string,
  overrides: Partial<PublicSharePhotoRow> = {},
): PublicSharePhotoRow {
  return makePhoto(id, { role: "stock", kind: "stock", ...overrides });
}

function makeRecord(
  photos: PublicSharePhotoRow[],
  item: Record<string, unknown> = ITEM,
): PublicShareRpcPayload {
  return {
    item: item as unknown as PublicShareRpcPayload["item"],
    photos,
  };
}

function mockClient(
  options: {
    rpcData?: unknown;
    rpcError?: { message: string } | null;
    downloadData?: Blob | null;
    downloadError?: { message: string } | null;
  } = {},
) {
  const rpc = vi.fn(async () => ({
    data: options.rpcData ?? null,
    error: options.rpcError ?? null,
  }));
  const download = vi.fn(async () => ({
    data: options.downloadData ?? null,
    error: options.downloadError ?? null,
  }));
  const from = vi.fn(() => ({ download }));
  const client = { rpc, storage: { from } };
  mocks.getPublicSupabaseClient.mockReturnValue(client);
  return { client, rpc, from, download };
}

function shareRequest(token = TOKEN, platform = "ebay") {
  return new Request(`${ORIGIN}/api/public/share/${token}/${platform}`);
}

function shareContext(token?: string, platform?: string) {
  return {
    params: Promise.resolve({
      token: token as string,
      platform: platform as string,
    }),
  };
}

function photoRequest(token = TOKEN, platform = "ebay", photoId = "photo-1") {
  return new Request(`${ORIGIN}/api/public/share/${token}/${platform}/photos/${photoId}`);
}

function photoContext(token?: string, platform?: string, photoId?: string) {
  return {
    params: Promise.resolve({
      token: token as string,
      platform: platform as string,
      photoId: photoId as string,
    }),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("parsePublicShareRpcPayload", () => {
  it("parses valid RPC payloads, strips unknown fields, and keeps only gallery photo fields", () => {
    const parsed = parsePublicShareRpcPayload({
      item: {
        ...ITEM,
        costBasisCents: 4200,
        conditionNotes: "INTERNAL-NOTES-MARKER",
        location: "LOCATION-MARKER",
        userId: "user-secret",
      },
      photos: [
        {
          id: "stock-1",
          role: "stock",
          kind: "stock",
          sortOrder: 0,
          storagePath: "stock/internal/stock-1.jpg",
          parentId: null,
          createdAt: "2026-12-20T00:00:00.000Z",
          userId: "user-secret",
        },
        {
          id: "enhanced-1",
          role: "enhanced",
          kind: "user",
          sortOrder: 1,
          storagePath: "user-secret/item-1/enhanced-1.jpg",
          parentId: "base-1",
        },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.item).toEqual(ITEM);
    expect(parsed?.item).not.toHaveProperty("costBasisCents");
    expect(parsed?.item).not.toHaveProperty("conditionNotes");
    expect(parsed?.item).not.toHaveProperty("location");
    expect(parsed?.item).not.toHaveProperty("userId");
    expect(parsed?.photos).toEqual([
      { id: "stock-1", role: "stock", kind: "stock", sortOrder: 0 },
      { id: "enhanced-1", role: "enhanced", kind: "user", sortOrder: 1 },
    ]);
    for (const photo of parsed?.photos ?? []) {
      expect(Object.keys(photo).sort()).toEqual(["id", "kind", "role", "sortOrder"]);
      expect(photo).not.toHaveProperty("storagePath");
      expect(photo).not.toHaveProperty("parentId");
      expect(photo).not.toHaveProperty("createdAt");
    }
  });

  it("accepts only finished statuses (ready, listed, sold)", () => {
    for (const status of ["ready", "listed", "sold"]) {
      const parsed = parsePublicShareRpcPayload({
        item: { ...ITEM, status },
        photos: [],
      });
      expect(parsed?.item.status).toBe(status);
    }
    for (const status of ["draft", "analyzing", "archived", "unknown"]) {
      expect(
        parsePublicShareRpcPayload({
          item: { ...ITEM, status },
          photos: [],
        }),
      ).toBeNull();
    }
  });

  it("sanitizes legacy defects and tags like the inventory repository", () => {
    const parsed = parsePublicShareRpcPayload({
      item: {
        ...ITEM,
        defects: "scuffed base plate",
        tags: ["camera", 42, null, { label: "film" }, "vintage"],
      },
      photos: [],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.item.defects).toEqual([]);
    expect(parsed?.item.tags).toEqual(["camera", "vintage"]);

    const { defects: _defects, tags: _tags, ...withoutArrays } = ITEM;
    const sanitizedDefaults = parsePublicShareRpcPayload({
      item: { ...withoutArrays, defects: null, tags: { not: "an array" } },
      photos: [],
    });
    expect(sanitizedDefaults?.item.defects).toEqual([]);
    expect(sanitizedDefaults?.item.tags).toEqual([]);

    const missingArrays = parsePublicShareRpcPayload({
      item: withoutArrays,
      photos: [],
    });
    expect(missingArrays?.item.defects).toEqual([]);
    expect(missingArrays?.item.tags).toEqual([]);
  });

  it("sanitizes the public listing shape and never fails the share on malformed listing JSON", () => {
    const parsed = parsePublicShareRpcPayload({
      item: { ...ITEM, listing: RAW_LISTING },
      photos: [],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.item.listing).toEqual(PUBLIC_LISTING);
    expect(parsed?.item.listing).not.toHaveProperty("source");
    expect(parsed?.item.listing).not.toHaveProperty("internalProviderPayload");
    expect(parsed?.item.listing?.package).not.toHaveProperty("carrierAccountId");
    expect(parsed?.item.listing?.itemSpecifics[0]).toEqual({
      name: "Brand",
      value: "Nikon",
    });
    expect(JSON.stringify(parsed)).not.toContain("PROVIDER-SECRET");
    expect(JSON.stringify(parsed)).not.toContain("INTERNAL-CARRIER");
    expect(JSON.stringify(parsed)).not.toContain("INTERNAL-SPEC-MARKER");

    for (const malformed of [
      { title: 123 },
      "legacy-string",
      [{ title: "array" }],
      { ...PUBLIC_LISTING, priceCents: -5 },
    ]) {
      const fallback = parsePublicShareRpcPayload({
        item: { ...ITEM, listing: malformed },
        photos: [],
      });
      expect(fallback).not.toBeNull();
      expect(fallback?.item.listing).toBeNull();
    }

    const { listing: _listing, ...withoutListing } = ITEM;
    const missingListing = parsePublicShareRpcPayload({
      item: withoutListing,
      photos: [],
    });
    expect(missingListing).not.toBeNull();
    expect(missingListing?.item.listing).toBeNull();
  });

  it("rejects unknown roles or kinds, missing fields, and more than 10 photos", () => {
    expect(
      parsePublicShareRpcPayload({
        item: ITEM,
        photos: [makePhoto("photo-1", { role: "video" as never })],
      }),
    ).toBeNull();

    expect(
      parsePublicShareRpcPayload({
        item: ITEM,
        photos: [
          {
            id: "photo-1",
            role: "original",
            kind: "other",
            sortOrder: 0,
          } as never,
        ],
      }),
    ).toBeNull();

    expect(
      parsePublicShareRpcPayload({
        item: ITEM,
        photos: [{ id: "photo-1", role: "original", sortOrder: 0 }],
      }),
    ).toBeNull();

    const elevenPhotos = Array.from({ length: 11 }, (_, index) =>
      makePhoto(`photo-${index}`, { sortOrder: index }),
    );
    expect(parsePublicShareRpcPayload({ item: ITEM, photos: elevenPhotos })).toBeNull();

    const tenPhotos = elevenPhotos.slice(0, 10);
    expect(
      parsePublicShareRpcPayload({ item: ITEM, photos: tenPhotos })?.photos,
    ).toHaveLength(10);

    expect(parsePublicShareRpcPayload({ item: ITEM, photos: "not-an-array" })).toBeNull();
    expect(parsePublicShareRpcPayload({ item: null, photos: [] })).toBeNull();
    expect(parsePublicShareRpcPayload(null)).toBeNull();
  });

  it("normalizes share tokens and platforms strictly", () => {
    expect(normalizePublicShareToken(TOKEN.toUpperCase())).toBe(TOKEN);
    expect(normalizePublicShareToken(` ${TOKEN} `)).toBe(TOKEN);
    expect(normalizePublicShareToken("not-a-uuid")).toBeNull();
    expect(normalizePublicShareToken(undefined)).toBeNull();

    expect(parsePublicSharePlatform("ebay")).toBe("ebay");
    expect(parsePublicSharePlatform("Facebook")).toBe("facebook");
    expect(parsePublicSharePlatform("craigslist")).toBeNull();
    expect(parsePublicSharePlatform(undefined)).toBeNull();
  });
});

describe("buildPublicSharePayload", () => {
  it("maps RPC-selected photos directly to absolute URLs with no storage metadata", () => {
    const record = {
      item: ITEM,
      photos: [
        makeStockPhoto("stock-1", { sortOrder: 0 }),
        makePhoto("enhanced-1", { role: "enhanced", sortOrder: 1 }),
        makePhoto("base-2", { sortOrder: 2 }),
      ],
    } as unknown as PublicShareRpcPayload;
    // Simulate extra runtime fields that were already stripped by the parser.
    (record.photos[0] as unknown as Record<string, unknown>).storagePath =
      "stock/internal/stock-1.jpg";
    (record.photos[1] as unknown as Record<string, unknown>).storagePath =
      "user-secret/item-1/enhanced-1.jpg";

    const payload = buildPublicSharePayload(record, {
      platform: "ebay",
      token: TOKEN,
      origin: `${ORIGIN}/`,
      generatedAt: "2026-12-28T10:00:00.000Z",
    });

    expect(payload.formatVersion).toBe(1);
    expect(payload.platform).toBe("ebay");
    expect(payload.generatedAt).toBe("2026-12-28T10:00:00.000Z");
    expect(payload.publicUrl).toBe(`${ORIGIN}/api/public/share/${TOKEN}/ebay`);
    expect(payload.photoLimit).toBe(10);
    expect(payload.photoCount).toBe(3);
    expect(payload.item).toEqual(ITEM);
    expect(payload.photos).toEqual([
      {
        url: `${ORIGIN}/api/public/share/${TOKEN}/ebay/photos/stock-1`,
        kind: "stock",
        role: "stock",
        sortOrder: 0,
      },
      {
        url: `${ORIGIN}/api/public/share/${TOKEN}/ebay/photos/enhanced-1`,
        kind: "user",
        role: "enhanced",
        sortOrder: 1,
      },
      {
        url: `${ORIGIN}/api/public/share/${TOKEN}/ebay/photos/base-2`,
        kind: "user",
        role: "original",
        sortOrder: 2,
      },
    ]);
    for (const photo of payload.photos) {
      expect(Object.keys(photo).sort()).toEqual(["kind", "role", "sortOrder", "url"]);
    }

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("storagePath");
    expect(serialized).not.toContain("user-secret");
    expect(serialized).not.toContain("internal/stock-1.jpg");
  });

  it("retains the RPC gallery order including every seller photo without re-selection", () => {
    const photos: PublicSharePhotoRow[] = [
      ...Array.from({ length: 3 }, (_, index) =>
        makeStockPhoto(`stock-${index}`, { sortOrder: index }),
      ),
      ...Array.from({ length: 7 }, (_, index) =>
        makePhoto(`user-${index}`, { sortOrder: index }),
      ),
    ];
    const payload = buildPublicSharePayload(makeRecord(photos), {
      platform: "ebay",
      token: TOKEN,
      origin: ORIGIN,
      generatedAt: "2026-12-28T10:00:00.000Z",
    });

    expect(payload.photoCount).toBe(10);
    expect(payload.photos.map((photo) => photo.url.split("/").pop())).toEqual([
      "stock-0",
      "stock-1",
      "stock-2",
      "user-0",
      "user-1",
      "user-2",
      "user-3",
      "user-4",
      "user-5",
      "user-6",
    ]);
    expect(payload.photos.map((photo) => photo.kind)).toEqual([
      "stock",
      "stock",
      "stock",
      "user",
      "user",
      "user",
      "user",
      "user",
      "user",
      "user",
    ]);

    const sellerOnly = Array.from({ length: 10 }, (_, index) =>
      makePhoto(`seller-${index}`, { sortOrder: index }),
    );
    const sellerPayload = buildPublicSharePayload(makeRecord(sellerOnly), {
      platform: "facebook",
      token: TOKEN,
      origin: ORIGIN,
      generatedAt: "2026-12-28T10:00:00.000Z",
    });
    expect(sellerPayload.photos).toHaveLength(10);
    expect(sellerPayload.photos.every((photo) => photo.kind === "user")).toBe(true);
  });

  it("defensively caps hand-built records at the platform limit on both platforms", () => {
    const photos = Array.from({ length: 12 }, (_, index) =>
      makePhoto(`photo-${index}`, { sortOrder: index }),
    );
    for (const platform of publicSharePlatforms) {
      const payload = buildPublicSharePayload(makeRecord(photos), {
        platform,
        token: TOKEN,
        origin: ORIGIN,
        generatedAt: "2026-12-28T10:00:00.000Z",
      });
      expect(payload.platform).toBe(platform);
      expect(payload.photoLimit).toBe(10);
      expect(payload.photoCount).toBe(10);
      expect(payload.photos).toHaveLength(10);
      expect(payload.photos[0]?.url).toBe(
        `${ORIGIN}/api/public/share/${TOKEN}/${platform}/photos/photo-0`,
      );
      expect(payload.publicUrl).toBe(`${ORIGIN}/api/public/share/${TOKEN}/${platform}`);
    }
  });

  it("generates an ISO timestamp when generatedAt is omitted and encodes photo URL parts", () => {
    const payload = buildPublicSharePayload(makeRecord([], ITEM), {
      platform: "facebook",
      token: TOKEN,
      origin: ORIGIN,
    });
    expect(payload.photos).toEqual([]);
    expect(payload.photoCount).toBe(0);
    expect(Number.isNaN(Date.parse(payload.generatedAt))).toBe(false);

    expect(
      publicSharePhotoUrl(
        "https://share.flipkit.test///",
        "a/b",
        "facebook",
        "photo id?",
      ),
    ).toBe(
      "https://share.flipkit.test/api/public/share/a%2Fb/facebook/photos/photo%20id%3F",
    );
  });
});

describe("GET /api/public/share/[token]/[platform]", () => {
  it("returns the sanitized public payload with stock-first photos and no-store headers", async () => {
    const rawRecord = {
      item: {
        ...ITEM,
        listing: RAW_LISTING,
        costBasisCents: 4200,
        conditionNotes: "INTERNAL-NOTES-MARKER",
        location: "LOCATION-MARKER",
        userId: "user-secret",
        storagePath: "user-secret/item-1/secret.jpg",
      },
      photos: [
        {
          id: "stock-1",
          role: "stock",
          kind: "stock",
          sortOrder: 0,
          storagePath: "stock/internal-stock.jpg",
          parentId: null,
          createdAt: "2026-12-20T00:00:00.000Z",
        },
        {
          id: "enhanced-1",
          role: "enhanced",
          kind: "user",
          sortOrder: 1,
          storagePath: "user-secret/item-1/enhanced-1.jpg",
          parentId: "base-1",
        },
        {
          id: "base-2",
          role: "original",
          kind: "user",
          sortOrder: 2,
          storagePath: "user-secret/item-1/base-2.jpg",
          parentId: null,
        },
      ],
    };
    const { rpc } = mockClient({ rpcData: rawRecord });

    const response = await shareGET(shareRequest(), shareContext(TOKEN, "ebay"));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("get_public_item_share", { p_token: TOKEN });

    const payload = await response.json();
    expect(payload).toMatchObject({
      formatVersion: 1,
      platform: "ebay",
      photoLimit: 10,
      photoCount: 3,
      publicUrl: `${ORIGIN}/api/public/share/${TOKEN}/ebay`,
    });
    expect(payload.item).toEqual({ ...ITEM, listing: PUBLIC_LISTING });
    expect(payload.photos).toEqual([
      {
        url: `${ORIGIN}/api/public/share/${TOKEN}/ebay/photos/stock-1`,
        kind: "stock",
        role: "stock",
        sortOrder: 0,
      },
      {
        url: `${ORIGIN}/api/public/share/${TOKEN}/ebay/photos/enhanced-1`,
        kind: "user",
        role: "enhanced",
        sortOrder: 1,
      },
      {
        url: `${ORIGIN}/api/public/share/${TOKEN}/ebay/photos/base-2`,
        kind: "user",
        role: "original",
        sortOrder: 2,
      },
    ]);
    for (const photo of payload.photos) {
      expect(Object.keys(photo).sort()).toEqual(["kind", "role", "sortOrder", "url"]);
    }

    const serialized = JSON.stringify(payload);
    for (const secret of [
      "INTERNAL-NOTES-MARKER",
      "LOCATION-MARKER",
      "user-secret",
      "internal-stock.jpg",
      "storagePath",
      "parentId",
      "costBasisCents",
      "conditionNotes",
      "userId",
      "PROVIDER-SECRET",
      "INTERNAL-CARRIER",
      "INTERNAL-SPEC-MARKER",
      '"source"',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("serves the RPC gallery on both platforms with platform-specific URLs and legacy array sanitizing", async () => {
    for (const platform of publicSharePlatforms) {
      const photos = [
        ...Array.from({ length: 8 }, (_, index) =>
          makeStockPhoto(`stock-${index}`, { sortOrder: index }),
        ),
        ...Array.from({ length: 2 }, (_, index) =>
          makePhoto(`user-${index}`, { sortOrder: index }),
        ),
      ];
      mockClient({
        rpcData: {
          item: { ...ITEM, status: "sold", defects: "legacy", tags: [1, "film"] },
          photos,
        },
      });
      const response = await shareGET(
        shareRequest(TOKEN, platform),
        shareContext(TOKEN, platform),
      );
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.photoLimit).toBe(10);
      expect(payload.photoCount).toBe(10);
      expect(payload.photos).toHaveLength(10);
      expect(payload.photos[0].url).toBe(
        `${ORIGIN}/api/public/share/${TOKEN}/${platform}/photos/stock-0`,
      );
      expect(payload.photos[9].url).toBe(
        `${ORIGIN}/api/public/share/${TOKEN}/${platform}/photos/user-1`,
      );
      expect(payload.photos[9].kind).toBe("user");
      expect(payload.item.status).toBe("sold");
      expect(payload.item.defects).toEqual([]);
      expect(payload.item.tags).toEqual(["film"]);
    }
  });

  it("returns 404 without calling Supabase for invalid token, platform, or missing params", async () => {
    const cases: Array<[Request, unknown]> = [
      [shareRequest("not-a-uuid", "ebay"), shareContext("not-a-uuid", "ebay")],
      [shareRequest(TOKEN, "craigslist"), shareContext(TOKEN, "craigslist")],
      [shareRequest(), shareContext()],
      [shareRequest(), undefined],
    ];

    for (const [request, context] of cases) {
      const response = await shareGET(request, context as never);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(await response.json()).toEqual({
        error: { code: "NOT_FOUND", message: "Public item not found." },
      });
    }
    expect(mocks.getPublicSupabaseClient).not.toHaveBeenCalled();
  });

  it("returns 404 when the RPC fails, returns no data, or returns malformed/non-finished data", async () => {
    const elevenPhotos = Array.from({ length: 11 }, (_, index) =>
      makePhoto(`photo-${index}`, { sortOrder: index }),
    );
    const requests: Array<Parameters<typeof mockClient>[0]> = [
      { rpcError: { message: "database detail should not leak" } },
      { rpcData: null },
      { rpcData: { item: { ...ITEM, status: "analyzing" }, photos: [] } },
      { rpcData: { item: { ...ITEM, status: "draft" }, photos: [] } },
      { rpcData: { item: { ...ITEM, status: "archived" }, photos: [] } },
      {
        rpcData: {
          item: ITEM,
          photos: [makePhoto("photo-1", { role: "video" as never })],
        },
      },
      {
        rpcData: {
          item: ITEM,
          photos: [{ id: "photo-1", role: "original", sortOrder: 0 }],
        },
      },
      { rpcData: { item: ITEM, photos: elevenPhotos } },
    ];

    for (const options of requests) {
      mockClient(options);
      const response = await shareGET(shareRequest(), shareContext(TOKEN, "ebay"));
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      const body = await response.json();
      expect(body).toEqual({
        error: { code: "NOT_FOUND", message: "Public item not found." },
      });
      expect(JSON.stringify(body)).not.toContain("database detail");
    }
  });

  it("fails closed with 503 when Supabase public configuration is missing", async () => {
    mocks.getPublicSupabaseClient.mockImplementation(() => {
      throw new ProviderNotConfiguredError("Supabase is not configured.");
    });

    const response = await shareGET(shareRequest(), shareContext(TOKEN, "ebay"));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await response.json()).toEqual({
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        message: "Supabase is not configured.",
      },
    });
  });
});

describe("GET /api/public/share/[token]/[platform]/photos/[photoId]", () => {
  const photoBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

  it("resolves the selected photo path via RPC and serves the bytes from the public bucket", async () => {
    const { rpc, from, download } = mockClient({
      rpcData: "user-1/item-1/enhanced-1.jpg",
      downloadData: new Blob([photoBytes], { type: "image/jpeg" }),
    });

    const response = await photoGET(
      photoRequest(TOKEN, "ebay", "enhanced-1"),
      photoContext(TOKEN, "ebay", "enhanced-1"),
    );

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("get_public_share_photo_path", {
      p_token: TOKEN,
      p_photo_id: "enhanced-1",
    });
    expect(from).toHaveBeenCalledWith("item-photos");
    expect(download).toHaveBeenCalledWith("user-1/item-1/enhanced-1.jpg");
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("content-disposition")).toBe(
      'inline; filename="photo-enhanced-1.jpg"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(photoBytes);
  });

  it("falls back to the file extension content type when the blob type is empty", async () => {
    const { rpc, download } = mockClient({
      rpcData: "user-1/item-1/photo.png",
      downloadData: new Blob([photoBytes]),
    });

    const response = await photoGET(
      photoRequest(TOKEN, "facebook", "photo-png"),
      photoContext(TOKEN, "facebook", "photo-png"),
    );

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("get_public_share_photo_path", {
      p_token: TOKEN,
      p_photo_id: "photo-png",
    });
    expect(download).toHaveBeenCalledWith("user-1/item-1/photo.png");
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-disposition")).toBe(
      'inline; filename="photo-photo-png.png"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("returns 404 without touching storage when the photo is unselected or superseded", async () => {
    const { rpc, from, download } = mockClient({
      rpcData: null,
      downloadData: new Blob([photoBytes], { type: "image/jpeg" }),
    });

    const response = await photoGET(
      photoRequest(TOKEN, "ebay", "base-1"),
      photoContext(TOKEN, "ebay", "base-1"),
    );

    expect(response.status).toBe(404);
    expect(rpc).toHaveBeenCalledWith("get_public_share_photo_path", {
      p_token: TOKEN,
      p_photo_id: "base-1",
    });
    expect(from).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await response.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Public photo not found." },
    });
  });

  it("returns 404 without touching storage when the path RPC returns an invalid value", async () => {
    for (const invalidPath of [
      "",
      "   ",
      123,
      { path: "user-1/item-1/photo-1.jpg" },
      true,
    ]) {
      const { rpc, from, download } = mockClient({
        rpcData: invalidPath,
        downloadData: new Blob([photoBytes], { type: "image/jpeg" }),
      });
      const response = await photoGET(
        photoRequest(TOKEN, "ebay", "photo-1"),
        photoContext(TOKEN, "ebay", "photo-1"),
      );
      expect(response.status).toBe(404);
      expect(rpc).toHaveBeenCalledWith("get_public_share_photo_path", {
        p_token: TOKEN,
        p_photo_id: "photo-1",
      });
      expect(from).not.toHaveBeenCalled();
      expect(download).not.toHaveBeenCalled();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    }
  });

  it("returns 404 without calling Supabase for invalid token, platform, photo id, or missing params", async () => {
    const cases: Array<[Request, unknown]> = [
      [
        photoRequest("bad-token", "ebay", "photo-1"),
        photoContext("bad-token", "ebay", "photo-1"),
      ],
      [
        photoRequest(TOKEN, "offerup", "photo-1"),
        photoContext(TOKEN, "offerup", "photo-1"),
      ],
      [photoRequest(TOKEN, "ebay", "   "), photoContext(TOKEN, "ebay", "   ")],
      [photoRequest(TOKEN, "ebay", ""), photoContext(TOKEN, "ebay", "")],
      [photoRequest(), photoContext(TOKEN, "ebay", undefined)],
      [photoRequest(), photoContext()],
      [photoRequest(), undefined],
    ];

    for (const [request, context] of cases) {
      const response = await photoGET(request, context as never);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(await response.json()).toEqual({
        error: { code: "NOT_FOUND", message: "Public photo not found." },
      });
    }
    expect(mocks.getPublicSupabaseClient).not.toHaveBeenCalled();
  });

  it("returns 404 when the path RPC fails or storage download fails, without leaking details", async () => {
    let mock = mockClient({
      rpcError: { message: "storage detail should not leak" },
    });
    let response = await photoGET(
      photoRequest(TOKEN, "ebay", "photo-1"),
      photoContext(TOKEN, "ebay", "photo-1"),
    );
    expect(response.status).toBe(404);
    expect(mock.rpc).toHaveBeenCalledWith("get_public_share_photo_path", {
      p_token: TOKEN,
      p_photo_id: "photo-1",
    });
    expect(mock.from).not.toHaveBeenCalled();
    expect(mock.download).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    let body = await response.json();
    expect(body).toEqual({
      error: { code: "NOT_FOUND", message: "Public photo not found." },
    });
    expect(JSON.stringify(body)).not.toContain("storage detail");

    mock = mockClient({
      rpcData: "user-1/item-1/photo-1.jpg",
      downloadError: { message: "storage detail should not leak" },
    });
    response = await photoGET(
      photoRequest(TOKEN, "ebay", "photo-1"),
      photoContext(TOKEN, "ebay", "photo-1"),
    );
    expect(response.status).toBe(404);
    expect(mock.from).toHaveBeenCalledWith("item-photos");
    expect(mock.download).toHaveBeenCalledWith("user-1/item-1/photo-1.jpg");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    body = await response.json();
    expect(body).toEqual({
      error: { code: "NOT_FOUND", message: "Public photo not found." },
    });
    expect(JSON.stringify(body)).not.toContain("storage detail");

    mock = mockClient({
      rpcData: "user-1/item-1/photo-1.jpg",
      downloadData: null,
    });
    response = await photoGET(
      photoRequest(TOKEN, "ebay", "photo-1"),
      photoContext(TOKEN, "ebay", "photo-1"),
    );
    expect(response.status).toBe(404);
    expect(mock.download).toHaveBeenCalledTimes(1);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("fails closed with 503 when Supabase public configuration is missing", async () => {
    mocks.getPublicSupabaseClient.mockImplementation(() => {
      throw new ProviderNotConfiguredError("Supabase is not configured.");
    });

    const response = await photoGET(
      photoRequest(TOKEN, "ebay", "photo-1"),
      photoContext(TOKEN, "ebay", "photo-1"),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await response.json()).toEqual({
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        message: "Supabase is not configured.",
      },
    });
  });
});
