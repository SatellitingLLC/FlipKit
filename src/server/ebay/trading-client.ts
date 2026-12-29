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
  requireEbayAccessToken,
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

type EbayTradingConfig = Pick<
  EbayServerConfig,
  "environment" | "marketplaceId" | "tradingCompatibilityLevel"
> & {
  clientSecret?: string | null;
  refreshToken?: string | null;
};

function buildTradingRequestBody(callName: string, innerXml: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><${callName}Request xmlns="urn:ebay:apis:eBLBaseComponents">${innerXml}</${callName}Request>`;
}

async function postTradingXml(
  config: EbayTradingConfig,
  callName: string,
  body: string,
  token: string,
): Promise<Response> {
  const hosts = ebayHosts(config.environment);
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
}

function parseTradingResponse<T>(
  config: EbayTradingConfig,
  callName: string,
  response: Response,
  text: string,
  secrets: Array<string | null | undefined>,
): T {
  if (response.status === 429) {
    const retryAfter = ebayRetryAfter(response.headers);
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
        ...secrets,
      ])}`,
      502,
    );
  }
  return root as T;
}

/**
 * Low-level Trading API XML call with an explicitly supplied OAuth access token
 * via X-EBAY-API-IAF-TOKEN. Used during OAuth onboarding before the seller's
 * refresh token is persisted.
 */
export async function ebayTradingCallWithToken<T = Record<string, unknown>>(
  config: EbayTradingConfig,
  callName: string,
  innerXml: string,
  accessToken: string,
): Promise<T> {
  requireEbayAccessToken(accessToken);
  const body = buildTradingRequestBody(callName, innerXml);
  const response = await postTradingXml(config, callName, body, accessToken);
  const text = await response.text();
  return parseTradingResponse<T>(config, callName, response, text, [accessToken]);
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
  const body = buildTradingRequestBody(callName, innerXml);
  let response = await postTradingXml(
    config,
    callName,
    body,
    await getEbayUserToken(config),
  );
  if (response.status === 401) {
    // Cached OAuth token may have been revoked/expired early; refresh once and retry.
    response = await postTradingXml(
      config,
      callName,
      body,
      await getEbayUserToken(config, { forceRefresh: true }),
    );
  }
  const text = await response.text();
  return parseTradingResponse<T>(config, callName, response, text, [config.refreshToken]);
}

export type EbaySellerIdentity = {
  ebayUserId: string;
  ebayUsername: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function optionalText(value: unknown): string | null {
  const text = asText(value);
  return text.length > 0 ? text : null;
}

/**
 * Resolves the seller's eBay UserID using a freshly exchanged OAuth access
 * token. Never exposes raw XML errors or tokens.
 */
export async function getEbayUserIdentity(
  config: EbayTradingConfig,
  accessToken: string,
): Promise<EbaySellerIdentity> {
  const root = await ebayTradingCallWithToken<Record<string, unknown>>(
    config,
    "GetUser",
    "<DetailLevel>ReturnAll</DetailLevel>",
    accessToken,
  );
  const userCandidate = asArray(root.User)[0];
  const user = isRecord(userCandidate) ? userCandidate : root;
  const ebayUserId = optionalText(user.UserID) ?? optionalText(root.UserID);
  if (!ebayUserId) {
    throw new ProviderRequestError(
      "eBay did not return your seller account ID. Try connecting your account again.",
      502,
    );
  }
  return { ebayUserId, ebayUsername: ebayUserId };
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
