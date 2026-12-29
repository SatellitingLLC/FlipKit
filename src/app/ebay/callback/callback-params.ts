import { resolveSafeNextUrl } from "@/lib/auth/redirect";

export const EBAY_OAUTH_STATE_COOKIE = "flipkit_ebay_oauth_state";
export const DEFAULT_EBAY_RETURN_TO = "/settings";

export type EbayCallbackParams =
  Record<string, string | string[] | undefined> | URLSearchParams;

export type EbayCallbackOutcome =
  | { kind: "code"; code: string }
  | { kind: "declined" }
  | { kind: "error"; error: string }
  | { kind: "missing" };

const MAX_CODE_LENGTH = 4096;
const MAX_ERROR_LENGTH = 64;
const MAX_RETURN_TO_LENGTH = 512;
const ALLOWED_RETURN_PATHS = new Set(["/ebay", "/settings"]);

function firstValue(value: string | string[] | undefined): string | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  const trimmed = candidate?.trim();
  return trimmed ? trimmed : null;
}

function readParam(params: EbayCallbackParams, key: string): string | null {
  if (params instanceof URLSearchParams) return firstValue(params.get(key) ?? undefined);
  return firstValue(params[key]);
}

export function parseEbayCallbackParams(params: EbayCallbackParams): EbayCallbackOutcome {
  const code = readParam(params, "code");
  if (code) {
    return { kind: "code", code: code.slice(0, MAX_CODE_LENGTH) };
  }

  const error = readParam(params, "error");
  if (error?.toLowerCase() === "access_denied") return { kind: "declined" };
  if (error) {
    const safeError =
      error.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, MAX_ERROR_LENGTH) || "unknown_error";
    return { kind: "error", error: safeError };
  }
  return { kind: "missing" };
}

/**
 * Restricts return paths to the two in-app surfaces that own the eBay connection
 * flow, preserving safe query/hash state while rejecting off-site or malformed
 * targets.
 */
export function sanitizeEbayReturnTo(value: string | null | undefined): string {
  if (typeof value !== "string") return DEFAULT_EBAY_RETURN_TO;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_RETURN_TO_LENGTH) {
    return DEFAULT_EBAY_RETURN_TO;
  }
  const resolved = resolveSafeNextUrl(trimmed, "https://flipkit.invalid");
  if (!ALLOWED_RETURN_PATHS.has(resolved.pathname)) return DEFAULT_EBAY_RETURN_TO;
  const normalized = `${resolved.pathname}${resolved.search}${resolved.hash}`;
  return normalized.length <= MAX_RETURN_TO_LENGTH ? normalized : DEFAULT_EBAY_RETURN_TO;
}

/** Builds a same-origin return URL with the `ebay` outcome query parameter set. */
export function ebayOutcomeUrl(
  origin: string,
  returnTo: string | null | undefined,
  outcome: string,
): URL {
  const target = new URL(sanitizeEbayReturnTo(returnTo), origin);
  target.searchParams.set("ebay", outcome);
  return target;
}
