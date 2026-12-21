import "server-only";
import { ebayEnvVarName, type getEbayConfig } from "@/lib/config/server";
import { ProviderRequestError } from "@/lib/errors";

export type EbayServerConfig = ReturnType<typeof getEbayConfig>;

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
    web: environment === "sandbox" ? "https://sandbox.ebay.com" : "https://www.ebay.com",
  };
}

function requireOAuthCredentials(config: EbayServerConfig): {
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

async function requestToken(
  config: EbayServerConfig,
  cacheKey: string,
  body: URLSearchParams,
  forceRefresh = false,
): Promise<string> {
  const cached = tokenCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }
  if (forceRefresh) tokenCache.delete(cacheKey);

  const { clientId, clientSecret } = requireOAuthCredentials(config);
  const basic = Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64");
  const hosts = ebayHosts(config.environment);

  let response: Response;
  try {
    response = await fetch(hosts.authToken, {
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
    throw new ProviderRequestError(
      "Could not reach eBay's OAuth endpoint. Check network access and try again.",
      502,
      error,
    );
  }

  const text = await response.text();
  if (!response.ok) {
    throw new ProviderRequestError(
      `eBay OAuth token request failed (${response.status}). Check the eBay client credentials, refresh token, and environment.`,
      response.status === 429 ? 429 : 502,
    );
  }
  let parsed: { access_token?: unknown; expires_in?: unknown };
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch (error) {
    throw new ProviderRequestError(
      "eBay returned an unreadable OAuth response.",
      502,
      error,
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
  return requestToken(config, cacheKey, body, options?.forceRefresh);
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
  const cacheKey = `user:${config.environment}:${config.clientId ?? ""}:${config.refreshToken.slice(-8)}`;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: config.refreshToken,
  });
  return requestToken(config, cacheKey, body, options?.forceRefresh);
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

async function fetchEbayApiOnce(
  config: EbayServerConfig,
  options: {
    method: "GET" | "POST" | "PUT" | "DELETE";
    path: string;
    tokenKind: "app" | "user";
    body?: unknown;
  },
  token: string,
): Promise<{ status: number; data: unknown; retryAfter: string | null }> {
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

export async function ebayFetch(
  config: EbayServerConfig,
  options: {
    method: "GET" | "POST" | "PUT" | "DELETE";
    path: string;
    tokenKind: "app" | "user";
    body?: unknown;
  },
): Promise<{ status: number; data: unknown; retryAfter: string | null }> {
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
