import "server-only";
import { NextResponse } from "next/server";
import { EBAY_OAUTH_STATE_COOKIE } from "@/app/ebay/callback/callback-params";
import { missingEbayAppEnvVars, type EbayAppConfig } from "@/lib/config/server";
import { ProviderNotConfiguredError } from "@/lib/errors";
import { jsonError } from "@/server/http";

const OAUTH_STATE_COOKIE_PATH = "/ebay/callback";

/** Extracts a safe audit result code without echoing arbitrary error details. */
export function errorResult(error: unknown): string {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
    ? (error as { code: string }).code
    : "failed";
}

export function noStoreError(error: unknown): NextResponse {
  const response = jsonError(error);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export function noStoreRedirect(destination: string | URL, status = 303): NextResponse {
  const response = NextResponse.redirect(destination, status);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export function isEbayOAuthConfigured(
  appConfig: EbayAppConfig,
): appConfig is EbayAppConfig & {
  clientId: string;
  clientSecret: string;
  ruName: string;
} {
  return Boolean(
    appConfig.oauthConfigured &&
    appConfig.environmentConfigured &&
    appConfig.clientId &&
    appConfig.clientSecret &&
    appConfig.ruName,
  );
}

function secureCookieForRequest(request: Request): boolean {
  try {
    if (new URL(request.url).protocol === "https:") return true;
  } catch {
    // Fall through to the production check for malformed test requests.
  }
  return process.env.NODE_ENV === "production";
}

export function setEbayOAuthStateCookie(
  response: NextResponse,
  request: Request,
  value: string,
  maxAge: number,
): void {
  response.cookies.set(EBAY_OAUTH_STATE_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookieForRequest(request),
    path: OAUTH_STATE_COOKIE_PATH,
    maxAge,
  });
}

export function clearEbayOAuthStateCookie(
  response: NextResponse,
  request: Request,
): void {
  setEbayOAuthStateCookie(response, request, "", 0);
}

export function requireEbayConnectionEnvironment(appConfig: EbayAppConfig): void {
  if (!appConfig.environmentConfigured) {
    throw new ProviderNotConfiguredError(
      `eBay seller connection is not configured. ${appConfig.environmentIssue ?? "EBAY_API_ENV is required and must be sandbox or production."}`,
    );
  }
}

export function requireEbayConnectionConfig(appConfig: EbayAppConfig): void {
  requireEbayConnectionEnvironment(appConfig);
  const missing = missingEbayAppEnvVars(appConfig);
  if (missing.length > 0) {
    throw new ProviderNotConfiguredError(
      `eBay seller connection is not configured for the ${appConfig.environment} environment. Add the missing server settings: ${missing.join(", ")}.`,
    );
  }
}
