import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ProviderRequestError } from "@/lib/errors";
import type { EbayServerConfig } from "@/server/ebay/client";
import { EbayRateLimitError } from "@/server/ebay/client";
import {
  EbayStockPhotoProvider,
  MAX_STOCK_PHOTO_BYTES,
} from "@/server/ebay/stock-photos";

type MockCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
  redirect: RequestRedirect | undefined;
};

type MockResponse = {
  status: number;
  body?: BodyInit | string | Record<string, unknown> | null;
  headers?: Record<string, string>;
};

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
    const call: MockCall = {
      url,
      method: init?.method ?? "GET",
      headers,
      body,
      redirect: init?.redirect,
    };
    calls.push(call);
    const mocked = handler(call);
    let responseBody: BodyInit | null = null;
    if (mocked.status !== 204 && mocked.body !== undefined && mocked.body !== null) {
      responseBody =
        typeof mocked.body === "string" ||
        mocked.body instanceof Uint8Array ||
        mocked.body instanceof ArrayBuffer ||
        (typeof Blob !== "undefined" && mocked.body instanceof Blob) ||
        (typeof ReadableStream !== "undefined" && mocked.body instanceof ReadableStream)
          ? (mocked.body as BodyInit)
          : JSON.stringify(mocked.body);
    }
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

let configCounter = 0;
function config(): EbayServerConfig {
  configCounter += 1;
  return {
    environment: "sandbox",
    environmentConfigured: true,
    environmentIssue: null,
    clientId: `stock-client-${configCounter}`,
    clientSecret: "test-client-secret",
    refreshToken: "test-refresh-token",
    fulfillmentPolicyId: null,
    freeShippingFulfillmentPolicyId: null,
    paymentPolicyId: null,
    returnPolicyId: null,
    merchantLocationKey: null,
    marketplaceId: "EBAY_US",
    tradingCompatibilityLevel: "1323",
    researchConfigured: true,
    listingManagementConfigured: false,
    publishConfigured: false,
  };
}

let wideJpeg: Buffer;
let smallPng: Buffer;
let svgImage: Buffer;
let gifImage: Buffer;

beforeAll(async () => {
  wideJpeg = await sharp({
    create: {
      width: 2400,
      height: 1200,
      channels: 3,
      background: { r: 20, g: 120, b: 210 },
    },
  })
    .jpeg()
    .toBuffer();
  smallPng = await sharp({
    create: {
      width: 40,
      height: 30,
      channels: 4,
      background: { r: 200, g: 100, b: 50, alpha: 0.5 },
    },
  })
    .png()
    .toBuffer();
  svgImage = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#336699"/></svg>',
  );
  gifImage = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );
});

function tokenResponse(call: MockCall): MockResponse | null {
  if (call.url.endsWith("/identity/v1/oauth2/token")) {
    return { status: 200, body: { access_token: "app-token", expires_in: 7200 } };
  }
  return null;
}

const EBAY_IMAGE_BASE = "https://i.ebayimg.com/images/g";

function imageResponse(
  body: Uint8Array,
  contentType?: string,
  headers: Record<string, string> = {},
): MockResponse {
  return {
    status: 200,
    body: new Uint8Array(body),
    headers: contentType ? { "content-type": contentType, ...headers } : headers,
  };
}

function searchResponse(urls: string[]): MockResponse {
  return {
    status: 200,
    body: {
      itemSummaries: urls.map((imageUrl) => ({ image: { imageUrl } })),
    },
  };
}

function stubSearchWithImages(
  urls: string[],
  imageHandler: (url: string) => MockResponse,
) {
  return stubFetch((call) => {
    const token = tokenResponse(call);
    if (token) return token;
    if (call.url.includes("/buy/browse/v1/item_summary/search?")) {
      return searchResponse(urls);
    }
    return imageHandler(call.url);
  });
}

function imageCalls(calls: MockCall[]): MockCall[] {
  return calls.filter(
    (call) =>
      !call.url.includes("/identity/v1/oauth2/token") &&
      !call.url.includes("/buy/browse/v1/item_summary/search"),
  );
}

describe("EbayStockPhotoProvider", () => {
  it("searches new fixed-price listings, dedupes image URLs, and converts images to JPEG", async () => {
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (call.url.includes("/buy/browse/v1/item_summary/search?")) {
        return {
          status: 200,
          body: {
            itemSummaries: [
              {
                image: { imageUrl: `${EBAY_IMAGE_BASE}/1.jpg#gallery` },
                thumbnailImages: [
                  { imageUrl: `${EBAY_IMAGE_BASE}/1.jpg` },
                  { imageUrl: `${EBAY_IMAGE_BASE}/2.png` },
                  { imageUrl: "not-a-url" },
                  { imageUrl: "ftp://i.ebayimg.com/ignored.jpg" },
                  { imageUrl: "http://i.ebayimg.com/ignored-http.jpg" },
                ],
              },
              {
                image: { imageUrl: `${EBAY_IMAGE_BASE}/2.png` },
                thumbnailImages: [
                  { imageUrl: `${EBAY_IMAGE_BASE}/1.jpg` },
                  { imageUrl: `${EBAY_IMAGE_BASE}/3.jpg` },
                ],
              },
            ],
          },
        };
      }
      if (call.url === `${EBAY_IMAGE_BASE}/1.jpg`) {
        return imageResponse(wideJpeg, "image/jpeg");
      }
      if (call.url === `${EBAY_IMAGE_BASE}/2.png`) {
        return imageResponse(smallPng, "image/png; charset=binary");
      }
      if (call.url === `${EBAY_IMAGE_BASE}/3.jpg`) {
        return imageResponse(wideJpeg, "image/jpeg");
      }
      return { status: 404 };
    });

    const provider = new EbayStockPhotoProvider(config());
    const candidates = await provider.fetchStockPhotos({
      query: "  Nikon   FG-20  camera  ",
      limit: 3,
    });

    const searchCall = calls.find((call) =>
      call.url.includes("/buy/browse/v1/item_summary/search?"),
    );
    expect(searchCall).toBeDefined();
    const searchUrl = new URL(searchCall!.url);
    expect(searchUrl.searchParams.get("q")).toBe("Nikon FG-20 camera");
    expect(searchUrl.searchParams.get("limit")).toBe("20");
    expect(searchUrl.searchParams.get("filter")).toBe(
      "conditions:{NEW},buyingOptions:{FIXED_PRICE}",
    );
    expect(searchCall!.headers.authorization).toBe("Bearer app-token");

    expect(candidates).toHaveLength(3);
    expect(candidates.map((candidate) => candidate.fileName)).toEqual([
      "stock-1.jpg",
      "stock-2.jpg",
      "stock-3.jpg",
    ]);
    expect(candidates.map((candidate) => candidate.sourceUrl)).toEqual([
      `${EBAY_IMAGE_BASE}/1.jpg`,
      `${EBAY_IMAGE_BASE}/2.png`,
      `${EBAY_IMAGE_BASE}/3.jpg`,
    ]);
    const fetchedImages = imageCalls(calls);
    expect(fetchedImages.map((call) => call.url)).toEqual([
      `${EBAY_IMAGE_BASE}/1.jpg`,
      `${EBAY_IMAGE_BASE}/2.png`,
      `${EBAY_IMAGE_BASE}/3.jpg`,
    ]);
    for (const call of fetchedImages) {
      expect(call.redirect).toBe("manual");
    }

    for (const candidate of candidates) {
      expect(candidate.blob.type).toBe("image/jpeg");
      const bytes = Buffer.from(await candidate.blob.arrayBuffer());
      expect(bytes[0]).toBe(0xff);
      expect(bytes[1]).toBe(0xd8);
      const metadata = await sharp(bytes).metadata();
      expect(metadata.format).toBe("jpeg");
      expect(metadata.width ?? 0).toBeLessThanOrEqual(1600);
      expect(metadata.height ?? 0).toBeLessThanOrEqual(1600);
    }
    const firstMetadata = await sharp(
      Buffer.from(await candidates[0]!.blob.arrayBuffer()),
    ).metadata();
    expect(firstMetadata.width).toBe(1600);
    expect(firstMetadata.height).toBe(800);
  });

  it("caps the query to 100 characters and respects limit and image failures", async () => {
    const longQuery = `${"A".repeat(60)}   ${"B".repeat(80)}`;
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (call.url.includes("/buy/browse/v1/item_summary/search?")) {
        return {
          status: 200,
          body: {
            itemSummaries: [
              {
                image: { imageUrl: `${EBAY_IMAGE_BASE}/oversize.jpg` },
                thumbnailImages: [
                  { imageUrl: `${EBAY_IMAGE_BASE}/missing.jpg` },
                  { imageUrl: `${EBAY_IMAGE_BASE}/invalid.jpg` },
                  { imageUrl: `${EBAY_IMAGE_BASE}/good.png` },
                  { imageUrl: `${EBAY_IMAGE_BASE}/not-needed.jpg` },
                ],
              },
            ],
          },
        };
      }
      if (call.url === `${EBAY_IMAGE_BASE}/oversize.jpg`) {
        return {
          status: 200,
          body: new Uint8Array(0),
          headers: {
            "content-type": "image/jpeg",
            "content-length": String(MAX_STOCK_PHOTO_BYTES + 1),
          },
        };
      }
      if (call.url === `${EBAY_IMAGE_BASE}/missing.jpg`) return { status: 404 };
      if (call.url === `${EBAY_IMAGE_BASE}/invalid.jpg`) {
        return imageResponse(Buffer.from("not an image"), "image/jpeg");
      }
      if (call.url === `${EBAY_IMAGE_BASE}/good.png`) {
        return imageResponse(smallPng, "image/png");
      }
      return { status: 500 };
    });

    const provider = new EbayStockPhotoProvider(config());
    const candidates = await provider.fetchStockPhotos({
      query: longQuery,
      limit: 1,
    });

    const searchCall = calls.find((call) =>
      call.url.includes("/buy/browse/v1/item_summary/search?"),
    );
    const searchUrl = new URL(searchCall!.url);
    const q = searchUrl.searchParams.get("q")!;
    expect(q).toHaveLength(100);
    expect(q).not.toMatch(/\s{2,}/);

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      fileName: "stock-1.jpg",
      sourceUrl: `${EBAY_IMAGE_BASE}/good.png`,
    });
    expect(imageCalls(calls).map((call) => call.url)).toEqual([
      `${EBAY_IMAGE_BASE}/oversize.jpg`,
      `${EBAY_IMAGE_BASE}/missing.jpg`,
      `${EBAY_IMAGE_BASE}/invalid.jpg`,
      `${EBAY_IMAGE_BASE}/good.png`,
    ]);
  });

  it("rejects a declared oversized content-length even with a valid image body", async () => {
    const { calls } = stubSearchWithImages(
      [`${EBAY_IMAGE_BASE}/declared-too-large.jpg`],
      () => ({
        status: 200,
        body: new Uint8Array(wideJpeg),
        headers: {
          "content-type": "image/jpeg",
          "content-length": String(MAX_STOCK_PHOTO_BYTES + 1),
        },
      }),
    );
    const provider = new EbayStockPhotoProvider(config());
    const candidates = await provider.fetchStockPhotos({ query: "camera", limit: 1 });

    expect(candidates).toEqual([]);
    expect(imageCalls(calls)).toHaveLength(1);
  });

  it("rejects streaming bodies that exceed the size cap without content-length", async () => {
    const chunkBytes = 1024 * 1024;
    let cancelled = false;
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(chunkBytes));
        if (pulls >= 64) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const { calls } = stubSearchWithImages([`${EBAY_IMAGE_BASE}/stream.jpg`], () => ({
      status: 200,
      body: stream,
      headers: { "content-type": "image/jpeg" },
    }));
    const provider = new EbayStockPhotoProvider(config());
    const candidates = await provider.fetchStockPhotos({ query: "camera", limit: 1 });

    expect(candidates).toEqual([]);
    expect(imageCalls(calls)).toHaveLength(1);
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(12);
  });

  it("only fetches https images from allowlisted eBay image hosts", async () => {
    const rejectedUrls = [
      "http://i.ebayimg.com/images/g/http.jpg",
      "https://ebay.com/images/g/other-host.jpg",
      "https://ebayimg.com/images/g/apex.jpg",
      "https://i.ebayimg.com.evil.example/images/g/spoof.jpg",
      "https://user:pass@i.ebayimg.com/images/g/credentials.jpg",
      "https://i.ebayimg.com:8443/images/g/nonstandard-port.jpg",
      "https://localhost/images/g/localhost.jpg",
      "https://127.0.0.1/images/g/loopback.jpg",
      "https://10.0.0.5/images/g/private-10.jpg",
      "https://172.16.0.5/images/g/private-172.jpg",
      "https://192.168.1.20/images/g/private-192.jpg",
      "https://[::1]/images/g/ipv6-loopback.jpg",
    ];
    const { calls } = stubSearchWithImages(rejectedUrls, () =>
      imageResponse(wideJpeg, "image/jpeg"),
    );
    const provider = new EbayStockPhotoProvider(config());
    const candidates = await provider.fetchStockPhotos({ query: "camera", limit: 3 });

    expect(candidates).toEqual([]);
    expect(imageCalls(calls)).toEqual([]);
  });

  it("does not follow redirects for image downloads", async () => {
    const redirectUrl = `${EBAY_IMAGE_BASE}/redirect.jpg`;
    const { calls } = stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      if (call.url.includes("/buy/browse/v1/item_summary/search?")) {
        return searchResponse([redirectUrl]);
      }
      if (call.url === redirectUrl) {
        return {
          status: 302,
          headers: { location: "https://evil.example/redirected.jpg" },
        };
      }
      if (call.url === "https://evil.example/redirected.jpg") {
        return imageResponse(wideJpeg, "image/jpeg");
      }
      return { status: 404 };
    });
    const provider = new EbayStockPhotoProvider(config());
    const candidates = await provider.fetchStockPhotos({ query: "camera", limit: 1 });

    expect(candidates).toEqual([]);
    const fetchedImages = imageCalls(calls);
    expect(fetchedImages.map((call) => call.url)).toEqual([redirectUrl]);
    expect(fetchedImages[0]?.redirect).toBe("manual");
  });

  it("rejects non-image content types", async () => {
    const urls = [
      `${EBAY_IMAGE_BASE}/html.jpg`,
      `${EBAY_IMAGE_BASE}/vector.svg`,
      `${EBAY_IMAGE_BASE}/missing-content-type.jpg`,
    ];
    const { calls } = stubSearchWithImages(urls, (url) => {
      if (url.endsWith("/html.jpg")) {
        return imageResponse(wideJpeg, "text/html; charset=utf-8");
      }
      if (url.endsWith("/vector.svg")) {
        return imageResponse(wideJpeg, "image/svg+xml");
      }
      return imageResponse(wideJpeg);
    });
    const provider = new EbayStockPhotoProvider(config());
    const candidates = await provider.fetchStockPhotos({ query: "camera", limit: 3 });

    expect(candidates).toEqual([]);
    expect(imageCalls(calls)).toHaveLength(3);
  });

  it("rejects decoded image formats outside JPEG, PNG, and WebP", async () => {
    const urls = [
      `${EBAY_IMAGE_BASE}/masked-svg.jpg`,
      `${EBAY_IMAGE_BASE}/masked-gif.jpg`,
    ];
    const { calls } = stubSearchWithImages(urls, (url) => {
      if (url.endsWith("/masked-svg.jpg")) {
        return imageResponse(svgImage, "image/jpeg");
      }
      return imageResponse(gifImage, "image/png");
    });
    const provider = new EbayStockPhotoProvider(config());
    const candidates = await provider.fetchStockPhotos({ query: "camera", limit: 2 });

    expect(candidates).toEqual([]);
    expect(imageCalls(calls)).toHaveLength(2);
  });

  it("bounds the number of image URL attempts", async () => {
    const manyUrls = Array.from(
      { length: 50 },
      (_, index) => `${EBAY_IMAGE_BASE}/missing-${index + 1}.jpg`,
    );

    const first = stubSearchWithImages(manyUrls, () => ({ status: 404 }));
    const lowLimit = await new EbayStockPhotoProvider(config()).fetchStockPhotos({
      query: "camera",
      limit: 1,
    });
    expect(lowLimit).toEqual([]);
    const lowAttempts = imageCalls(first.calls).map((call) => call.url);
    expect(lowAttempts).toEqual(manyUrls.slice(0, 12));

    const second = stubSearchWithImages(manyUrls, () => ({ status: 404 }));
    const highLimit = await new EbayStockPhotoProvider(config()).fetchStockPhotos({
      query: "camera",
      limit: 50,
    });
    expect(highLimit).toEqual([]);
    const highAttempts = imageCalls(second.calls).map((call) => call.url);
    expect(highAttempts).toEqual(manyUrls.slice(0, 30));
  });

  it("returns no candidates without fetching for invalid or non-positive limits", async () => {
    const { fn } = stubFetch(() => ({ status: 200, body: {} }));
    const provider = new EbayStockPhotoProvider(config());
    for (const limit of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
      -0,
      -5,
      0.9,
    ]) {
      await expect(
        provider.fetchStockPhotos({ query: "camera", limit }),
      ).resolves.toEqual([]);
    }
    expect(fn).not.toHaveBeenCalled();
  });

  it("truncates fractional positive limits", async () => {
    const urls = [
      `${EBAY_IMAGE_BASE}/fraction-1.jpg`,
      `${EBAY_IMAGE_BASE}/fraction-2.jpg`,
      `${EBAY_IMAGE_BASE}/fraction-3.jpg`,
    ];
    const { calls } = stubSearchWithImages(urls, () =>
      imageResponse(smallPng, "image/png"),
    );
    const provider = new EbayStockPhotoProvider(config());
    const candidates = await provider.fetchStockPhotos({ query: "camera", limit: 2.9 });

    expect(candidates).toHaveLength(2);
    expect(candidates.map((candidate) => candidate.sourceUrl)).toEqual(urls.slice(0, 2));
    expect(imageCalls(calls).map((call) => call.url)).toEqual(urls.slice(0, 2));
  });

  it("throws a safe rate-limit error when eBay returns 429", async () => {
    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return {
        status: 429,
        body: { errors: [{ message: "Rate limit exceeded" }] },
        headers: { "retry-after": "30" },
      };
    });
    const provider = new EbayStockPhotoProvider(config());
    const error = await provider
      .fetchStockPhotos({ query: "camera", limit: 3 })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(EbayRateLimitError);
    expect(error).toBeInstanceOf(ProviderRequestError);
    expect((error as EbayRateLimitError).status).toBe(429);
    expect((error as EbayRateLimitError).retryAfter).toBe("30");
    expect((error as Error).message).toContain("rate-limited the product photo search");
  });

  it("throws safe provider errors for 401, 403, and 500 search failures", async () => {
    const provider = new EbayStockPhotoProvider(config());
    for (const status of [401, 403]) {
      stubFetch((call) => {
        const token = tokenResponse(call);
        if (token) return token;
        return { status, body: { errors: [{ message: "Invalid access token" }] } };
      });
      const rejected = await provider
        .fetchStockPhotos({ query: "camera", limit: 3 })
        .catch((caught: unknown) => caught);
      expect(rejected).toBeInstanceOf(ProviderRequestError);
      expect((rejected as ProviderRequestError).status).toBe(502);
      expect((rejected as Error).message).toContain(
        "eBay rejected the product photo search credentials",
      );
    }

    stubFetch((call) => {
      const token = tokenResponse(call);
      if (token) return token;
      return {
        status: 500,
        body: { errors: [{ longMessage: "Internal error with test-client-secret" }] },
      };
    });
    const failure = await provider
      .fetchStockPhotos({ query: "camera", limit: 3 })
      .catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(ProviderRequestError);
    expect((failure as ProviderRequestError).status).toBe(502);
    const message = (failure as Error).message;
    expect(message).toContain("eBay product photo search failed (500)");
    expect(message).not.toContain("test-client-secret");
  });
});
