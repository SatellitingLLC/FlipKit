import "server-only";
import type { getEbayConfig } from "@/lib/config/server";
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
      "eBay OAuth credentials are not configured on the server.",
      503,
    );
  }
  return { clientId: config.clientId, clientSecret: config.clientSecret };
}

async function requestToken(
  config: EbayServerConfig,
  cacheKey: string,
  body: URLSearchParams,
): Promise<string> {
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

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

/** Application token for Buy/Browse API (client credentials grant). */
export async function getEbayApplicationToken(config: EbayServerConfig): Promise<string> {
  const cacheKey = `app:${config.environment}:${config.clientId ?? ""}`;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: "https://api.ebay.com/oauth/api_scope",
  });
  return requestToken(config, cacheKey, body);
}

/** User token for Sell APIs, refreshed from the configured long-lived refresh token. */
export async function getEbayUserToken(config: EbayServerConfig): Promise<string> {
  if (!config.refreshToken) {
    throw new ProviderRequestError(
      "EBAY_REFRESH_TOKEN is not configured on the server.",
      503,
    );
  }
  const cacheKey = `user:${config.environment}:${config.clientId ?? ""}:${config.refreshToken.slice(-8)}`;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: config.refreshToken,
  });
  return requestToken(config, cacheKey, body);
}

export async function ebayFetch(
  config: EbayServerConfig,
  options: {
    method: "GET" | "POST" | "PUT" | "DELETE";
    path: string;
    tokenKind: "app" | "user";
    body?: unknown;
  },
): Promise<{ status: number; data: unknown }> {
  const hosts = ebayHosts(config.environment);
  const token =
    options.tokenKind === "app"
      ? await getEbayApplicationToken(config)
      : await getEbayUserToken(config);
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
  return { status: response.status, data };
}

/** Extracts a user-safe message from an eBay error payload, ignoring tokens/headers. */
export function ebayErrorMessage(data: unknown, fallback: string): string {
  if (!data || typeof data !== "object") return fallback;
  const errors = (data as { errors?: unknown }).errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const first = errors[0] as { message?: unknown; longMessage?: unknown };
    const message = first.longMessage ?? first.message;
    if (typeof message === "string" && message.trim())
      return message.trim().slice(0, 300);
  }
  const message = (data as { message?: unknown }).message;
  if (typeof message === "string" && message.trim()) return message.trim().slice(0, 300);
  return fallback;
}

export { ebayHosts };
