import "server-only";
import { createHash } from "node:crypto";
import { ebayEnvVarName, type EbayConfig } from "@/lib/config/server";
import { EbayReconnectRequiredError, ProviderRequestError } from "@/lib/errors";

export type EbayServerConfig = EbayConfig;

export type EbayOAuthCredentialsConfig = Pick<
  EbayConfig,
  "environment" | "clientId" | "clientSecret"
>;

/** Scopes requested for the in-app seller OAuth connection. */
export const EBAY_OAUTH_SCOPES = [
  "https://api.ebay.com/oauth/api_scope",
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
] as const;

type CachedToken = {
  token: string;
  expiresAt: number;
};

const tokenCache = new Map<string, CachedToken>();

function ebayHosts(environment: "production" | "sandbox") {
  const api =
    environment === "sandbox" ? "https://api.sandbox.ebay.com" : "https://api.ebay.com";
  return {
    api,
    authToken: `${api}/identity/v1/oauth2/token`,
    oauthAuthorize:
      environment === "sandbox"
        ? "https://auth.sandbox.ebay.com/oauth2/authorize"
        : "https://auth.ebay.com/oauth2/authorize",
    web: environment === "sandbox" ? "https://sandbox.ebay.com" : "https://www.ebay.com",
  };
}

function requireOAuthCredentials(config: EbayOAuthCredentialsConfig): {
  clientId: string;
  clientSecret: string;
} {
  if (!config.clientId || !config.clientSecret) {
    throw new ProviderRequestError(
      `eBay OAuth credentials are not configured on the server. Add ${ebayEnvVarName(config.environment, "CLIENT_ID")} and ${ebayEnvVarName(config.environment, "CLIENT_SECRET")} for the ${config.environment} environment.`,
      503,
    );
  }
  return { clientId: config.clientId, clientSecret: config.clientSecret };
}

function refreshTokenFingerprint(refreshToken: string): string {
  return createHash("sha256").update(refreshToken, "utf8").digest("hex");
}

function userTokenCacheKey(
  config: EbayOAuthCredentialsConfig,
  refreshToken: string,
): string {
  return `user:${config.environment}:${config.clientId ?? ""}:${refreshTokenFingerprint(refreshToken)}`;
}

type EbayOAuthTokenHttpResult = {
  response: Response;
  parsed: Record<string, unknown>;
  parsedOk: boolean;
};

export async function postEbayOAuthTokenRequest(
  config: EbayOAuthCredentialsConfig,
  body: URLSearchParams,
  networkErrorMessage: string,
): Promise<EbayOAuthTokenHttpResult> {
  const { clientId, clientSecret } = requireOAuthCredentials(config);
  const basic = Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64");
  let response: Response;
  try {
    response = await fetch(ebayHosts(config.environment).authToken, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      signal: AbortSignal.timeout(25_000),
      cache: "no-store",
    });
  } catch (error) {
    throw new ProviderRequestError(networkErrorMessage, 502, error);
  }

  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  let parsedOk = false;
  if (text.trim().length > 0) {
    try {
      const candidate = JSON.parse(text) as unknown;
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
        parsedOk = true;
      }
    } catch {
      parsed = {};
    }
  }
  return { response, parsed, parsedOk };
}

function isInvalidRefreshGrant(parsed: Record<string, unknown>): boolean {
  const error = typeof parsed.error === "string" ? parsed.error.toLowerCase() : "";
  const description =
    typeof parsed.error_description === "string"
      ? parsed.error_description.toLowerCase()
      : "";
  return (
    error.includes("invalid_grant") ||
    error.includes("invalid_refresh_token") ||
    description.includes("invalid_grant") ||
    description.includes("invalid refresh token")
  );
}

async function requestToken(
  config: EbayOAuthCredentialsConfig,
  cacheKey: string,
  body: URLSearchParams,
  options: { forceRefresh?: boolean; grantType: "client_credentials" | "refresh_token" },
): Promise<string> {
  const cached = tokenCache.get(cacheKey);
  if (!options.forceRefresh && cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }
  if (options.forceRefresh) tokenCache.delete(cacheKey);

  const { response, parsed } = await postEbayOAuthTokenRequest(
    config,
    body,
    "Could not reach eBay's OAuth endpoint. Check network access and try again.",
  );
  if (!response.ok) {
    if (
      options.grantType === "refresh_token" &&
      (response.status === 400 || response.status === 401) &&
      isInvalidRefreshGrant(parsed)
    ) {
      tokenCache.delete(cacheKey);
      throw new EbayReconnectRequiredError(
        "Your eBay connection expired or was revoked. Reconnect your eBay seller account in Settings.",
      );
    }
    throw new ProviderRequestError(
      `eBay OAuth token request failed (${response.status}). Check the eBay client credentials, refresh token, and environment.`,
      response.status === 429 ? 429 : 502,
    );
  }
  if (typeof parsed.access_token !== "string" || parsed.access_token.length === 0) {
    throw new ProviderRequestError(
      "eBay OAuth response did not include an access token.",
      502,
    );
  }
  const expiresIn = typeof parsed.expires_in === "number" ? parsed.expires_in : 7200;
  tokenCache.set(cacheKey, {
    token: parsed.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
  });
  return parsed.access_token;
}

type EbayTokenOptions = { forceRefresh?: boolean };

/** Application token for Buy/Browse API (client credentials grant). */
export async function getEbayApplicationToken(
  config: EbayServerConfig,
  options?: EbayTokenOptions,
): Promise<string> {
  const cacheKey = `app:${config.environment}:${config.clientId ?? ""}`;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: "https://api.ebay.com/oauth/api_scope",
  });
  return requestToken(config, cacheKey, body, {
    forceRefresh: options?.forceRefresh,
    grantType: "client_credentials",
  });
}

/**
 * Requests a user access token from an explicit refresh token. Cache entries are
 * keyed by environment, client ID, and a SHA-256 fingerprint of the refresh token,
 * so reconnecting or switching sellers never reuses a stale token.
 */
export async function getEbayUserAccessToken(
  config: EbayOAuthCredentialsConfig,
  refreshToken: string,
  options?: EbayTokenOptions,
): Promise<string> {
  if (typeof refreshToken !== "string" || refreshToken.trim().length === 0) {
    throw new ProviderRequestError(
      "eBay seller refresh token is missing. Reconnect your eBay account in Settings.",
      503,
    );
  }
  const cacheKey = userTokenCacheKey(config, refreshToken);
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  return requestToken(config, cacheKey, body, {
    forceRefresh: options?.forceRefresh,
    grantType: "refresh_token",
  });
}

/** User token for Sell APIs, refreshed from the configured long-lived refresh token. */
export async function getEbayUserToken(
  config: EbayServerConfig,
  options?: EbayTokenOptions,
): Promise<string> {
  if (!config.refreshToken) {
    throw new ProviderRequestError(
      `${ebayEnvVarName(config.environment, "REFRESH_TOKEN")} is not configured on the server.`,
      503,
    );
  }
  return getEbayUserAccessToken(config, config.refreshToken, options);
}

export function ebayRetryAfter(headers: Headers): string | null {
  const raw = headers.get("retry-after");
  if (!raw) return null;
  const safe = raw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 64);
  return safe || null;
}

type EbayApiRequestOptions = {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
};

type EbayApiResponse = {
  status: number;
  data: unknown;
  retryAfter: string | null;
};

async function fetchEbayApiOnce(
  config: Pick<EbayConfig, "environment" | "marketplaceId">,
  options: EbayApiRequestOptions,
  token: string,
): Promise<EbayApiResponse> {
  const hosts = ebayHosts(config.environment);
  let response: Response;
  try {
    response = await fetch(`${hosts.api}${options.path}`, {
      method: options.method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "Content-Language": "en-US",
        "X-EBAY-C-MARKETPLACE-ID": config.marketplaceId,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(35_000),
      cache: "no-store",
    });
  } catch (error) {
    throw new ProviderRequestError(
      "Could not reach the eBay API. Check network access and try again.",
      502,
      error,
    );
  }

  const text = await response.text();
  let data: unknown = null;
  if (text.length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { status: response.status, data, retryAfter: ebayRetryAfter(response.headers) };
}

export function requireEbayAccessToken(token: unknown): asserts token is string {
  if (typeof token !== "string" || token.trim().length === 0) {
    throw new ProviderRequestError(
      "eBay access token is missing. Reconnect your eBay account in Settings.",
      503,
    );
  }
}

/** Calls a Sell API endpoint with an explicitly supplied user access token. */
export async function ebayFetchWithToken(
  config: Pick<EbayConfig, "environment" | "marketplaceId">,
  token: string,
  options: EbayApiRequestOptions,
): Promise<EbayApiResponse> {
  requireEbayAccessToken(token);
  return fetchEbayApiOnce(config, options, token);
}

export async function ebayFetch(
  config: EbayServerConfig,
  options: {
    method: "GET" | "POST" | "PUT" | "DELETE";
    path: string;
    tokenKind: "app" | "user";
    body?: unknown;
  },
): Promise<EbayApiResponse> {
  const token =
    options.tokenKind === "app"
      ? await getEbayApplicationToken(config)
      : await getEbayUserToken(config);
  const first = await fetchEbayApiOnce(config, options, token);
  if (first.status !== 401) return first;

  // A cached token can expire or be revoked server-side before its local expiry.
  // Invalidate it, fetch a fresh token once, and retry the request once.
  const freshToken =
    options.tokenKind === "app"
      ? await getEbayApplicationToken(config, { forceRefresh: true })
      : await getEbayUserToken(config, { forceRefresh: true });
  return fetchEbayApiOnce(config, options, freshToken);
}

export class EbayRateLimitError extends ProviderRequestError {
  readonly retryAfter: string | null;

  constructor(message: string, retryAfter: string | null = null) {
    super(message, 429);
    this.name = "EbayRateLimitError";
    this.retryAfter = retryAfter;
  }
}

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export function redactEbaySensitiveText(
  input: string,
  secrets: Array<string | null | undefined> = [],
): string {
  let text = input;
  for (const secret of secrets) {
    const value = secret?.trim();
    if (value && value.length >= 4) {
      text = text.split(value).join("[redacted]");
    }
  }
  text = text
    .replace(EMAIL_PATTERN, "[email redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
      "[redacted]",
    )
    .replace(
      /\b(access_token|refresh_token|client_secret|id_token|authorization|token)\b(\s*[:=]\s*)["']?[^\s"'&,;]+["']?/gi,
      "$1$2[redacted]",
    )
    .replace(/\b(?:token|secret)[-_][A-Za-z0-9._-]{4,}\b/gi, "[redacted]")
    .replace(/\b[A-Za-z0-9._~+/=-]{32,}\b/g, "[redacted]");
  return text.trim().slice(0, 300);
}

/** Extracts a user-safe, redacted message from an eBay error payload. */
export function ebayErrorMessage(
  data: unknown,
  fallback: string,
  secrets: Array<string | null | undefined> = [],
): string {
  if (!data || typeof data !== "object") return fallback;
  const errors = (data as { errors?: unknown }).errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const first = errors[0] as { message?: unknown; longMessage?: unknown };
    const message = first.longMessage ?? first.message;
    if (typeof message === "string" && message.trim()) {
      return redactEbaySensitiveText(message, secrets);
    }
  }
  const message = (data as { message?: unknown }).message;
  if (typeof message === "string" && message.trim()) {
    return redactEbaySensitiveText(message, secrets);
  }
  return fallback;
}

export function ebayApiError(
  operation: string,
  status: number,
  data: unknown,
  retryAfter: string | null = null,
  secrets: Array<string | null | undefined> = [],
): ProviderRequestError {
  if (status === 429) {
    const suffix = retryAfter ? ` Retry-After: ${retryAfter}.` : "";
    return new EbayRateLimitError(
      `eBay ${operation} failed (429): rate limited.${suffix}`,
      retryAfter,
    );
  }
  return new ProviderRequestError(
    `eBay ${operation} failed (${status}): ${ebayErrorMessage(data, "unexpected response", secrets)}`,
    502,
  );
}

export { ebayHosts };
