import "server-only";
import { XMLParser } from "fast-xml-parser";
import { ProviderRequestError } from "@/lib/errors";
import type { EbayServerConfig } from "./client";
import {
  EbayRateLimitError,
  ebayHosts,
  ebayRetryAfter,
  getEbayUserToken,
  redactEbaySensitiveText,
} from "./client";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  removeNSPrefix: true,
  isArray: (name) =>
    [
      "Item",
      "PictureURL",
      "NameValueList",
      "Value",
      "Errors",
      "Error",
      "Variation",
    ].includes(name),
});

const SITE_IDS: Record<string, number> = {
  EBAY_US: 0,
  EBAY_CA: 2,
  EBAY_GB: 3,
  EBAY_AU: 15,
  EBAY_DE: 77,
  EBAY_FR: 71,
  EBAY_IT: 101,
  EBAY_ES: 186,
  EBAY_IE: 205,
};

export function ebaySiteId(marketplaceId: string): number {
  return SITE_IDS[marketplaceId] ?? 0;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

type TradingError = {
  ErrorCode?: unknown;
  ShortMessage?: unknown;
  LongMessage?: unknown;
  Error?: TradingError | TradingError[];
};

function collectTradingErrors(root: Record<string, unknown>): TradingError[] {
  const errors: TradingError[] = [];
  for (const entry of asArray(root.Errors as TradingError | TradingError[] | undefined)) {
    if (!entry || typeof entry !== "object") continue;
    // Trading API errors put ErrorCode/ShortMessage/LongMessage directly inside each
    // repeated <Errors> element. Keep a defensive fallback for nested <Error> payloads.
    const nested = asArray(entry.Error).filter((candidate): candidate is TradingError =>
      Boolean(candidate && typeof candidate === "object"),
    );
    if (nested.length > 0) errors.push(...nested);
    else errors.push(entry);
  }
  return errors;
}

/**
 * Low-level Trading API XML call. Uses OAuth via X-EBAY-API-IAF-TOKEN (never the legacy
 * Auth'n'Auth token) and is used to list ALL active seller listings, including ones
 * created outside FlipKit.
 */
export async function ebayTradingCall<T = Record<string, unknown>>(
  config: EbayServerConfig,
  callName: string,
  innerXml: string,
): Promise<T> {
  const hosts = ebayHosts(config.environment);
  const body = `<?xml version="1.0" encoding="utf-8"?><${callName}Request xmlns="urn:ebay:apis:eBLBaseComponents">${innerXml}</${callName}Request>`;
  const post = async (token: string): Promise<Response> => {
    try {
      return await fetch(`${hosts.api}/ws/api.dll`, {
        method: "POST",
        headers: {
          "X-EBAY-API-CALL-NAME": callName,
          "X-EBAY-API-SITEID": String(ebaySiteId(config.marketplaceId)),
          "X-EBAY-API-COMPATIBILITY-LEVEL": config.tradingCompatibilityLevel,
          "X-EBAY-API-IAF-TOKEN": token,
          "Content-Type": "text/xml; charset=utf-8",
        },
        body,
        signal: AbortSignal.timeout(35_000),
        cache: "no-store",
      });
    } catch (error) {
      throw new ProviderRequestError(
        "Could not reach the eBay Trading API. Check network access and try again.",
        502,
        error,
      );
    }
  };

  let response = await post(await getEbayUserToken(config));
  if (response.status === 401) {
    // Cached OAuth token may have been revoked/expired early; refresh once and retry.
    response = await post(await getEbayUserToken(config, { forceRefresh: true }));
  }
  const retryAfter = ebayRetryAfter(response.headers);
  const text = await response.text();
  if (response.status === 429) {
    const suffix = retryAfter ? ` Retry-After: ${retryAfter}.` : "";
    throw new EbayRateLimitError(
      `eBay Trading API ${callName} failed (429): rate limited.${suffix}`,
      retryAfter,
    );
  }
  if (!response.ok && text.trim().length === 0) {
    throw new ProviderRequestError(
      `eBay Trading API ${callName} request failed (${response.status}).`,
      502,
    );
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(text) as Record<string, unknown>;
  } catch (error) {
    throw new ProviderRequestError(
      `eBay Trading API ${callName} returned unreadable XML.`,
      502,
      error,
    );
  }
  const root = parsed[`${callName}Response`] as Record<string, unknown> | undefined;
  if (!root) {
    throw new ProviderRequestError(
      `eBay Trading API ${callName} returned an unexpected response.`,
      502,
    );
  }
  const ack = typeof root.Ack === "string" ? root.Ack : "";
  const errors = collectTradingErrors(root);
  if (ack === "Failure" || (!ack && errors.length > 0)) {
    const first = errors[0];
    const message =
      asText(first?.LongMessage) ||
      asText(first?.ShortMessage) ||
      "eBay rejected the request.";
    throw new ProviderRequestError(
      `eBay ${callName} failed: ${redactEbaySensitiveText(message, [
        config.clientSecret,
        config.refreshToken,
      ])}`,
      502,
    );
  }
  return root as T;
}

export function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value && typeof value === "object" && "#text" in value) {
    return asText((value as { "#text": unknown })["#text"]);
  }
  return "";
}

export function asNumber(value: unknown, fallback = 0): number {
  const n = Number(asText(value));
  return Number.isFinite(n) ? n : fallback;
}

export function parseXmlAmount(
  value: unknown,
): { cents: number; currency: string } | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") {
    const node = value as { "#text"?: unknown; "@_currencyID"?: unknown };
    const amount = Number(asText(node["#text"]));
    if (!Number.isFinite(amount)) return null;
    const currency =
      typeof node["@_currencyID"] === "string" ? node["@_currencyID"] : "USD";
    return { cents: Math.round(amount * 100), currency };
  }
  const amount = Number(asText(value));
  if (!Number.isFinite(amount)) return null;
  return { cents: Math.round(amount * 100), currency: "USD" };
}
