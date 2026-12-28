import "server-only";
import sharp from "sharp";
import type {
  StockPhotoCandidate,
  StockPhotoProvider,
  StockPhotoRequest,
} from "@/features/capture/stock-photos";
import { getEbayConfig } from "@/lib/config/server";
import { ProviderRequestError } from "@/lib/errors";
import type { EbayServerConfig } from "./client";
import { EbayRateLimitError, ebayErrorMessage, ebayFetch } from "./client";

const MAX_QUERY_LENGTH = 100;
const SEARCH_LIMIT = "20";
const SEARCH_FILTER = "conditions:{NEW},buyingOptions:{FIXED_PRICE}";
const IMAGE_FETCH_TIMEOUT_MS = 15_000;
const DOWNLOAD_DEADLINE_MS = 60_000;
const MIN_IMAGE_ATTEMPTS = 12;
const MAX_IMAGE_ATTEMPTS = 30;
const IMAGE_ATTEMPTS_PER_RESULT = 3;
const MAX_INPUT_PIXELS = 40_000_000;
const EBAY_IMAGE_HOST_SUFFIX = ".ebayimg.com";
const ALLOWED_IMAGE_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_IMAGE_FORMATS = new Set(["jpeg", "jpg", "png", "webp"]);
export const MAX_STOCK_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_STOCK_PHOTO_DIMENSION = 1600;
const STOCK_PHOTO_JPEG_QUALITY = 86;

type BrowseImage = { imageUrl?: unknown };
type BrowseItemSummary = {
  image?: BrowseImage | null;
  thumbnailImages?: BrowseImage[] | null;
};
type BrowseSearchResponse = { itemSummaries?: BrowseItemSummary[] | null };

function cleanQuery(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
  return normalized || "product";
}

function isLocalOrPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.includes(":")) {
    return (
      host === "::" ||
      host === "::1" ||
      host.startsWith("::ffff:") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      /^fe[89ab]/.test(host)
    );
  }
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) {
    return false;
  }
  const octets = parts.map(Number);
  if (octets.some((value) => value > 255)) return false;
  const [first, second] = octets as [number, number, number, number];
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

function normalizeStockImageUrl(value: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port !== "" && parsed.port !== "443") return null;
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    isLocalOrPrivateHostname(hostname) ||
    (hostname !== "i.ebayimg.com" && !hostname.endsWith(EBAY_IMAGE_HOST_SUFFIX))
  ) {
    return null;
  }
  parsed.hash = "";
  return parsed.toString();
}

function collectImageUrls(data: unknown): string[] {
  const payload = (data ?? {}) as BrowseSearchResponse;
  const summaries = Array.isArray(payload.itemSummaries) ? payload.itemSummaries : [];
  const urls: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value !== "string") return;
    const normalized = normalizeStockImageUrl(value);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    urls.push(normalized);
  };
  for (const summary of summaries) {
    if (!summary || typeof summary !== "object") continue;
    add(summary.image?.imageUrl);
    if (Array.isArray(summary.thumbnailImages)) {
      for (const thumbnail of summary.thumbnailImages) {
        add(thumbnail?.imageUrl);
      }
    }
  }
  return urls;
}

async function downloadImageBuffer(
  url: string,
  timeoutMs: number,
): Promise<Buffer | null> {
  if (!normalizeStockImageUrl(url)) return null;
  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
      redirect: "manual",
    });
  } catch {
    return null;
  }
  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400) ||
    !response.ok
  ) {
    return null;
  }
  const contentTypeHeader = response.headers.get("content-type");
  const contentType = contentTypeHeader
    ? (contentTypeHeader.split(";")[0]?.trim().toLowerCase() ?? "")
    : "";
  if (!ALLOWED_IMAGE_CONTENT_TYPES.has(contentType)) return null;
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const declaredBytes = Number(declared);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_STOCK_PHOTO_BYTES) {
      return null;
    }
  }
  const body = response.body;
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_STOCK_PHOTO_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return null;
  }
  if (totalBytes === 0) return null;
  return Buffer.concat(
    chunks.map((chunk) => Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)),
    totalBytes,
  );
}

async function convertToStockJpeg(buffer: Buffer): Promise<Buffer | null> {
  try {
    const metadata = await sharp(buffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
    }).metadata();
    if (!metadata.format || !ALLOWED_IMAGE_FORMATS.has(metadata.format)) {
      return null;
    }
    const jpeg = await sharp(buffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
    })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({
        width: MAX_STOCK_PHOTO_DIMENSION,
        height: MAX_STOCK_PHOTO_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: STOCK_PHOTO_JPEG_QUALITY })
      .toBuffer();
    return jpeg.length > 0 ? jpeg : null;
  } catch {
    return null;
  }
}

/**
 * Finds new-condition fixed-price listings on eBay and downloads their product
 * images as JPEG stock photos. Search failures throw safe provider errors so the
 * capture pipeline can record a warning; individual image failures are skipped.
 */
export class EbayStockPhotoProvider implements StockPhotoProvider {
  readonly id = "ebay_stock_photos";
  readonly label = "eBay product photos";

  constructor(private readonly config: EbayServerConfig = getEbayConfig()) {}

  async fetchStockPhotos(input: StockPhotoRequest): Promise<StockPhotoCandidate[]> {
    if (!Number.isFinite(input.limit)) return [];
    const limit = Math.trunc(input.limit);
    if (limit <= 0) return [];

    const params = new URLSearchParams({
      q: cleanQuery(input.query ?? ""),
      limit: SEARCH_LIMIT,
      filter: SEARCH_FILTER,
    });
    const { status, data, retryAfter } = await ebayFetch(this.config, {
      method: "GET",
      path: `/buy/browse/v1/item_summary/search?${params.toString()}`,
      tokenKind: "app",
    });

    if (status < 200 || status >= 300) {
      if (status === 401 || status === 403) {
        throw new ProviderRequestError(
          "eBay rejected the product photo search credentials or the Buy API scope. Confirm your eBay app keyset and OAuth scopes.",
          502,
        );
      }
      if (status === 429) {
        const suffix = retryAfter ? ` Retry-After: ${retryAfter}.` : "";
        throw new EbayRateLimitError(
          `eBay rate-limited the product photo search. Try again shortly.${suffix}`,
          retryAfter,
        );
      }
      throw new ProviderRequestError(
        `eBay product photo search failed (${status}): ${ebayErrorMessage(data, "unexpected response", [this.config.clientSecret, this.config.refreshToken])}`,
        502,
      );
    }

    const urls = collectImageUrls(data);
    const maxAttempts = Math.min(
      MAX_IMAGE_ATTEMPTS,
      Math.max(MIN_IMAGE_ATTEMPTS, limit * IMAGE_ATTEMPTS_PER_RESULT),
    );
    const deadline = Date.now() + DOWNLOAD_DEADLINE_MS;
    const candidates: StockPhotoCandidate[] = [];
    let attempts = 0;
    for (const url of urls) {
      if (candidates.length >= limit || attempts >= maxAttempts) break;
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) break;
      attempts += 1;
      const buffer = await downloadImageBuffer(
        url,
        Math.min(IMAGE_FETCH_TIMEOUT_MS, remainingMs),
      );
      if (!buffer) continue;
      const jpeg = await convertToStockJpeg(buffer);
      if (!jpeg) continue;
      candidates.push({
        blob: new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }),
        fileName: `stock-${candidates.length + 1}.jpg`,
        sourceUrl: url,
      });
    }
    return candidates;
  }
}
