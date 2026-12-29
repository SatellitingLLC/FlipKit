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
const PHOTO_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const NOT_FOUND_ITEM = {
  error: { code: "NOT_FOUND", message: "Public item not found." },
};
const NOT_FOUND_PHOTO = {
  error: { code: "NOT_FOUND", message: "Public photo not found." },
};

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
  package: { ...PUBLIC_LISTING.package, carrierAccountId: "INTERNAL-CARRIER" },
  itemSpecifics: [
    { name: "Brand", value: "Nikon", internalNote: "INTERNAL-SPEC-MARKER" },
  ],
};

const RAW_ITEM = {
  ...ITEM,
  costBasisCents: 4200,
  conditionNotes: "INTERNAL-NOTES-MARKER",
  location: "LOCATION-MARKER",
  userId: "user-secret",
  storagePath: "user-secret/item-1/secret.jpg",
};

const RAW_PHOTOS = [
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
  {
    id: "base-2",
    role: "original",
    kind: "user",
    sortOrder: 2,
    storagePath: "user-secret/item-1/base-2.jpg",
    parentId: null,
  },
];

function makePhoto(
  id: string,
  overrides: Partial<PublicSharePhotoRow> = {},
): PublicSharePhotoRow {
  return { id, role: "original", kind: "user", sortOrder: 0, ...overrides };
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
  mocks.getPublicSupabaseClient.mockReturnValue({ rpc, storage: { from } });
  return { rpc, from, download };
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

function expectPublicHeaders(response: Response) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("public share parsing and payload building", () => {
  it("strips internal item/photo fields and sanitizes legacy arrays", () => {
    const parsed = parsePublicShareRpcPayload({
      item: {
        ...RAW_ITEM,
        defects: "scuffed base plate",
        tags: ["camera", 42, null, { label: "film" }, "vintage"],
      },
      photos: RAW_PHOTOS,
    });
    expect(parsed?.item).toEqual({ ...ITEM, defects: [], tags: ["camera", "vintage"] });
    expect(parsed?.photos).toEqual([
      { id: "stock-1", role: "stock", kind: "stock", sortOrder: 0 },
      { id: "enhanced-1", role: "enhanced", kind: "user", sortOrder: 1 },
      { id: "base-2", role: "original", kind: "user", sortOrder: 2 },
    ]);
    for (const photo of parsed?.photos ?? []) {
      expect(Object.keys(photo).sort()).toEqual(["id", "kind", "role", "sortOrder"]);
    }
    const serialized = JSON.stringify(parsed);
    for (const marker of [
      "INTERNAL-NOTES-MARKER",
      "LOCATION-MARKER",
      "user-secret",
      "storagePath",
      "parentId",
      "costBasisCents",
    ]) {
      expect(serialized).not.toContain(marker);
    }

    const { defects: _defects, tags: _tags, ...withoutArrays } = ITEM;
    const defaults = parsePublicShareRpcPayload({
      item: { ...withoutArrays, defects: null, tags: { not: "an array" } },
      photos: [],
    });
    expect(defaults?.item).toMatchObject({ defects: [], tags: [] });
  });

  it("accepts only finished statuses and validates gallery rows with a 10-photo cap", () => {
    for (const status of ["ready", "listed", "sold"]) {
      expect(
        parsePublicShareRpcPayload({ item: { ...ITEM, status }, photos: [] })?.item
          .status,
      ).toBe(status);
    }
    for (const status of ["draft", "analyzing", "archived", "unknown"]) {
      expect(
        parsePublicShareRpcPayload({ item: { ...ITEM, status }, photos: [] }),
      ).toBeNull();
    }

    for (const photos of [
      [makePhoto("photo-1", { role: "video" as never })],
      [{ id: "photo-1", role: "original", kind: "other", sortOrder: 0 } as never],
      [{ id: "photo-1", role: "original", sortOrder: 0 }],
      "not-an-array",
    ]) {
      expect(parsePublicShareRpcPayload({ item: ITEM, photos })).toBeNull();
    }

    const tenPhotos = Array.from({ length: 10 }, (_, index) =>
      makePhoto(`photo-${index}`, { sortOrder: index }),
    );
    expect(
      parsePublicShareRpcPayload({ item: ITEM, photos: tenPhotos })?.photos,
    ).toHaveLength(10);
    expect(
      parsePublicShareRpcPayload({
        item: ITEM,
        photos: [...tenPhotos, makePhoto("photo-10")],
      }),
    ).toBeNull();
    expect(parsePublicShareRpcPayload({ item: null, photos: [] })).toBeNull();
    expect(parsePublicShareRpcPayload(null)).toBeNull();
  });

  it("sanitizes the public listing shape and never fails the share on malformed listing JSON", () => {
    const parsed = parsePublicShareRpcPayload({
      item: { ...ITEM, listing: RAW_LISTING },
      photos: [],
    });
    expect(parsed?.item.listing).toEqual(PUBLIC_LISTING);
    const serialized = JSON.stringify(parsed);
    for (const marker of [
      "PROVIDER-SECRET",
      "INTERNAL-CARRIER",
      "INTERNAL-SPEC-MARKER",
      "internalProviderPayload",
    ]) {
      expect(serialized).not.toContain(marker);
    }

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
      expect(fallback?.item.listing).toBeNull();
    }
    const { listing: _listing, ...withoutListing } = ITEM;
    expect(
      parsePublicShareRpcPayload({ item: withoutListing, photos: [] })?.item.listing,
    ).toBeNull();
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

  it("maps RPC-selected photos to URLs without storage metadata and defensively caps the gallery", () => {
    const record = makeRecord([
      makeStockPhoto("stock-1", { sortOrder: 0 }),
      makePhoto("enhanced-1", { role: "enhanced", sortOrder: 1 }),
      makePhoto("base-2", { sortOrder: 2 }),
    ]);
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
    expect(payload).toMatchObject({
      formatVersion: 1,
      platform: "ebay",
      generatedAt: "2026-12-28T10:00:00.000Z",
      publicUrl: `${ORIGIN}/api/public/share/${TOKEN}/ebay`,
      photoLimit: 10,
      photoCount: 3,
      item: ITEM,
    });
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
    for (const marker of ["storagePath", "user-secret", "internal/stock-1.jpg"]) {
      expect(serialized).not.toContain(marker);
    }

    const twelve = Array.from({ length: 12 }, (_, index) =>
      makePhoto(`photo-${index}`, { sortOrder: index }),
    );
    for (const platform of publicSharePlatforms) {
      const capped = buildPublicSharePayload(makeRecord(twelve), {
        platform,
        token: TOKEN,
        origin: ORIGIN,
      });
      expect(capped.photoLimit).toBe(10);
      expect(capped.photoCount).toBe(10);
      expect(capped.photos).toHaveLength(10);
      expect(capped.photos[0]?.url).toBe(
        `${ORIGIN}/api/public/share/${TOKEN}/${platform}/photos/photo-0`,
      );
      expect(capped.publicUrl).toBe(`${ORIGIN}/api/public/share/${TOKEN}/${platform}`);
      expect(Number.isNaN(Date.parse(capped.generatedAt))).toBe(false);
    }

    expect(publicSharePhotoUrl(`${ORIGIN}///`, "a/b", "facebook", "photo id?")).toBe(
      `${ORIGIN}/api/public/share/a%2Fb/facebook/photos/photo%20id%3F`,
    );
  });

  it("keeps RPC gallery order and all 10 seller photos without reselecting", () => {
    const mixed: PublicSharePhotoRow[] = [
      ...Array.from({ length: 8 }, (_, index) =>
        makeStockPhoto(`stock-${index}`, { sortOrder: index }),
      ),
      ...Array.from({ length: 2 }, (_, index) =>
        makePhoto(`user-${index}`, { sortOrder: index }),
      ),
    ];
    const payload = buildPublicSharePayload(makeRecord(mixed), {
      platform: "facebook",
      token: TOKEN,
      origin: ORIGIN,
    });
    const expectedUrls = [
      ...Array.from(
        { length: 8 },
        (_, index) =>
          `${ORIGIN}/api/public/share/${TOKEN}/facebook/photos/stock-${index}`,
      ),
      `${ORIGIN}/api/public/share/${TOKEN}/facebook/photos/user-0`,
      `${ORIGIN}/api/public/share/${TOKEN}/facebook/photos/user-1`,
    ];
    expect(payload.photos.map((photo) => photo.url)).toEqual(expectedUrls);
    expect(payload.photos.map((photo) => photo.kind)).toEqual([
      ...Array(8).fill("stock"),
      "user",
      "user",
    ]);
  });
});

describe("GET /api/public/share/[token]/[platform]", () => {
  it("returns the sanitized public payload with no-store/noindex headers", async () => {
    const { rpc } = mockClient({
      rpcData: { item: { ...RAW_ITEM, listing: RAW_LISTING }, photos: RAW_PHOTOS },
    });

    const response = await shareGET(shareRequest(), shareContext(TOKEN, "ebay"));
    expect(response.status).toBe(200);
    expectPublicHeaders(response);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("get_public_item_share", { p_token: TOKEN });

    const payload = await response.json();
    expect(payload).toMatchObject({
      formatVersion: 1,
      platform: "ebay",
      photoLimit: 10,
      photoCount: 3,
      publicUrl: `${ORIGIN}/api/public/share/${TOKEN}/ebay`,
      item: { ...ITEM, listing: PUBLIC_LISTING },
    });
    expect(payload.photos.map((photo: { url: string }) => photo.url)).toEqual([
      `${ORIGIN}/api/public/share/${TOKEN}/ebay/photos/stock-1`,
      `${ORIGIN}/api/public/share/${TOKEN}/ebay/photos/enhanced-1`,
      `${ORIGIN}/api/public/share/${TOKEN}/ebay/photos/base-2`,
    ]);
    const serialized = JSON.stringify(payload);
    for (const marker of [
      "INTERNAL-NOTES-MARKER",
      "LOCATION-MARKER",
      "user-secret",
      "internal/stock-1.jpg",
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
      expect(serialized).not.toContain(marker);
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
      expectPublicHeaders(response);
      expect(await response.json()).toEqual(NOT_FOUND_ITEM);
    }
    expect(mocks.getPublicSupabaseClient).not.toHaveBeenCalled();
  });

  it("returns 404 without leaking details when the RPC fails or returns invalid data", async () => {
    const elevenPhotos = Array.from({ length: 11 }, (_, index) =>
      makePhoto(`photo-${index}`, { sortOrder: index }),
    );
    const requests: Array<Parameters<typeof mockClient>[0]> = [
      { rpcError: { message: "database detail should not leak" } },
      { rpcData: null },
      { rpcData: { item: { ...ITEM, status: "analyzing" }, photos: [] } },
      {
        rpcData: {
          item: ITEM,
          photos: [makePhoto("photo-1", { role: "video" as never })],
        },
      },
      { rpcData: { item: ITEM, photos: elevenPhotos } },
    ];
    for (const options of requests) {
      mockClient(options);
      const response = await shareGET(shareRequest(), shareContext(TOKEN, "ebay"));
      expect(response.status).toBe(404);
      expectPublicHeaders(response);
      const body = await response.json();
      expect(body).toEqual(NOT_FOUND_ITEM);
      expect(JSON.stringify(body)).not.toContain("database detail");
    }
  });
});

describe("GET /api/public/share/[token]/[platform]/photos/[photoId]", () => {
  it("resolves selected photo paths via RPC and serves bytes from the public bucket", async () => {
    const cases = [
      {
        platform: "ebay",
        photoId: "enhanced-1",
        path: "user-1/item-1/enhanced-1.jpg",
        blob: () => new Blob([PHOTO_BYTES], { type: "image/jpeg" }),
        contentType: "image/jpeg",
        disposition: 'inline; filename="photo-enhanced-1.jpg"',
      },
      {
        platform: "facebook",
        photoId: "photo-png",
        path: "user-1/item-1/photo.png",
        blob: () => new Blob([PHOTO_BYTES]),
        contentType: "image/png",
        disposition: 'inline; filename="photo-photo-png.png"',
      },
    ] as const;

    for (const entry of cases) {
      const { rpc, from, download } = mockClient({
        rpcData: entry.path,
        downloadData: entry.blob(),
      });
      const response = await photoGET(
        photoRequest(TOKEN, entry.platform, entry.photoId),
        photoContext(TOKEN, entry.platform, entry.photoId),
      );
      expect(response.status).toBe(200);
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith("get_public_share_photo_path", {
        p_token: TOKEN,
        p_photo_id: entry.photoId,
      });
      expect(from).toHaveBeenCalledWith("item-photos");
      expect(download).toHaveBeenCalledWith(entry.path);
      expect(response.headers.get("content-type")).toBe(entry.contentType);
      expect(response.headers.get("content-disposition")).toBe(entry.disposition);
      expectPublicHeaders(response);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(PHOTO_BYTES);
    }
  });

  it("returns 404 without touching storage when the photo is unselected or the path RPC value is invalid", async () => {
    for (const rpcData of [
      null,
      "",
      "   ",
      123,
      { path: "user-1/item-1/photo-1.jpg" },
      true,
    ]) {
      const { rpc, from, download } = mockClient({
        rpcData,
        downloadData: new Blob([PHOTO_BYTES], { type: "image/jpeg" }),
      });
      const response = await photoGET(
        photoRequest(TOKEN, "ebay", "photo-1"),
        photoContext(TOKEN, "ebay", "photo-1"),
      );
      expect(response.status).toBe(404);
      expectPublicHeaders(response);
      expect(rpc).toHaveBeenCalledWith("get_public_share_photo_path", {
        p_token: TOKEN,
        p_photo_id: "photo-1",
      });
      expect(from).not.toHaveBeenCalled();
      expect(download).not.toHaveBeenCalled();
      expect(await response.json()).toEqual(NOT_FOUND_PHOTO);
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
      [photoRequest(), undefined],
    ];
    for (const [request, context] of cases) {
      const response = await photoGET(request, context as never);
      expect(response.status).toBe(404);
      expectPublicHeaders(response);
      expect(await response.json()).toEqual(NOT_FOUND_PHOTO);
    }
    expect(mocks.getPublicSupabaseClient).not.toHaveBeenCalled();
  });

  it("returns 404 without leaking details when the path RPC, download, or blob is missing", async () => {
    const cases = [
      {
        options: { rpcError: { message: "storage detail should not leak" } },
        downloads: false,
      },
      {
        options: {
          rpcData: "user-1/item-1/photo-1.jpg",
          downloadError: { message: "storage detail should not leak" },
        },
        downloads: true,
      },
      {
        options: { rpcData: "user-1/item-1/photo-1.jpg", downloadData: null },
        downloads: true,
      },
    ] as const;
    for (const { options, downloads } of cases) {
      const mock = mockClient(options);
      const response = await photoGET(
        photoRequest(TOKEN, "ebay", "photo-1"),
        photoContext(TOKEN, "ebay", "photo-1"),
      );
      expect(response.status).toBe(404);
      expectPublicHeaders(response);
      expect(mock.rpc).toHaveBeenCalledWith("get_public_share_photo_path", {
        p_token: TOKEN,
        p_photo_id: "photo-1",
      });
      expect(mock.from).toHaveBeenCalledTimes(downloads ? 1 : 0);
      expect(mock.download).toHaveBeenCalledTimes(downloads ? 1 : 0);
      const body = await response.json();
      expect(body).toEqual(NOT_FOUND_PHOTO);
      expect(JSON.stringify(body)).not.toContain("storage detail");
    }
  });

  it("fails closed with 503 when Supabase public configuration is missing", async () => {
    mocks.getPublicSupabaseClient.mockImplementation(() => {
      throw new ProviderNotConfiguredError("Supabase is not configured.");
    });
    const calls = [
      () => shareGET(shareRequest(), shareContext(TOKEN, "ebay")),
      () =>
        photoGET(
          photoRequest(TOKEN, "ebay", "photo-1"),
          photoContext(TOKEN, "ebay", "photo-1"),
        ),
    ];
    for (const call of calls) {
      const response = await call();
      expect(response.status).toBe(503);
      expectPublicHeaders(response);
      expect(await response.json()).toEqual({
        error: {
          code: "PROVIDER_NOT_CONFIGURED",
          message: "Supabase is not configured.",
        },
      });
    }
  });
});
