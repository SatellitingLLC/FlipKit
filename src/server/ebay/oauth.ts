import "server-only";
import { missingEbayAppEnvVars, type EbayAppConfig } from "@/lib/config/server";
import { ProviderNotConfiguredError, ProviderRequestError } from "@/lib/errors";
import { EBAY_OAUTH_SCOPES, ebayHosts, postEbayOAuthTokenRequest } from "./client";

type EbayOAuthTokenResult = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

function requireOAuthAppConfig(appConfig: EbayAppConfig): {
  clientId: string;
  clientSecret: string;
  ruName: string;
} {
  if (!appConfig.environmentConfigured) {
    throw new ProviderNotConfiguredError(
      `eBay OAuth is not configured. ${appConfig.environmentIssue ?? "EBAY_API_ENV is required and must be sandbox or production."}`,
    );
  }
  if (!appConfig.clientId || !appConfig.clientSecret || !appConfig.ruName) {
    const missing = missingEbayAppEnvVars(appConfig, { requireRuName: true });
    throw new ProviderNotConfiguredError(
      `eBay seller connection is not configured for the ${appConfig.environment} environment. Add the missing server settings: ${missing.join(", ")}.`,
    );
  }
  return {
    clientId: appConfig.clientId,
    clientSecret: appConfig.clientSecret,
    ruName: appConfig.ruName,
  };
}

type BuildEbayConsentUrlInput = {
  appConfig: EbayAppConfig;
  state: string;
  /** Optional; not sent unless explicitly requested. */
  prompt?: "login" | null;
};

/** Builds the eBay user consent URL using the environment's RuName as redirect_uri. */
export function buildEbayConsentUrl(input: BuildEbayConsentUrlInput): string {
  const { clientId, ruName } = requireOAuthAppConfig(input.appConfig);
  const state = typeof input.state === "string" ? input.state.trim() : "";
  if (state.length === 0 || state.length > 4096) {
    throw new ProviderRequestError(
      "Could not start eBay connection: OAuth state is invalid.",
      500,
    );
  }
  const authorizeUrl = new URL(ebayHosts(input.appConfig.environment).oauthAuthorize);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: ruName,
    response_type: "code",
    scope: EBAY_OAUTH_SCOPES.join(" "),
    state,
  });
  if (input.prompt === "login") params.set("prompt", "login");
  authorizeUrl.search = params.toString();
  return authorizeUrl.toString();
}

function isInvalidGrant(parsed: Record<string, unknown>): boolean {
  const error = typeof parsed.error === "string" ? parsed.error.toLowerCase() : "";
  const description =
    typeof parsed.error_description === "string"
      ? parsed.error_description.toLowerCase()
      : "";
  return (
    error.includes("invalid_grant") ||
    description.includes("invalid_grant") ||
    error.includes("invalid_code") ||
    description.includes("invalid code")
  );
}

/** Exchanges an authorization code for seller OAuth tokens without leaking secrets. */
export async function exchangeEbayAuthorizationCode(
  appConfig: EbayAppConfig,
  code: string,
): Promise<EbayOAuthTokenResult> {
  const { clientId, clientSecret, ruName } = requireOAuthAppConfig(appConfig);
  const trimmedCode = typeof code === "string" ? code.trim() : "";
  if (trimmedCode.length === 0 || trimmedCode.length > 4096) {
    throw new ProviderRequestError(
      "eBay authorization code is missing or invalid. Try connecting again.",
      400,
    );
  }
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: trimmedCode,
    redirect_uri: ruName,
  });
  const { response, parsed } = await postEbayOAuthTokenRequest(
    { environment: appConfig.environment, clientId, clientSecret },
    body,
    "Could not reach eBay to finish connecting your account. Check network access and try again.",
  );
  if (!response.ok) {
    if ((response.status === 400 || response.status === 401) && isInvalidGrant(parsed)) {
      throw new ProviderRequestError(
        "eBay rejected the authorization code or it has expired. Try connecting your account again.",
        400,
      );
    }
    throw new ProviderRequestError(
      `eBay could not complete the seller connection (${response.status}). Try connecting again.`,
      response.status === 429 ? 429 : 502,
    );
  }
  const accessToken =
    typeof parsed.access_token === "string" ? parsed.access_token.trim() : "";
  const refreshToken =
    typeof parsed.refresh_token === "string" ? parsed.refresh_token.trim() : "";
  if (accessToken.length === 0) {
    throw new ProviderRequestError(
      "eBay OAuth response did not include an access token. Try connecting again.",
      502,
    );
  }
  if (refreshToken.length === 0) {
    throw new ProviderRequestError(
      "eBay did not return a refresh token. Make sure you grant all requested permissions, then try connecting again.",
      502,
    );
  }
  const rawExpiresIn = parsed.expires_in;
  const expiresIn =
    typeof rawExpiresIn === "number" && Number.isFinite(rawExpiresIn) && rawExpiresIn > 0
      ? rawExpiresIn
      : typeof rawExpiresIn === "string" && Number(rawExpiresIn) > 0
        ? Number(rawExpiresIn)
        : 7200;
  return { accessToken, refreshToken, expiresIn };
}
