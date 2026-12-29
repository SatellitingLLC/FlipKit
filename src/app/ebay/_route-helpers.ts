import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { EBAY_OAUTH_STATE_COOKIE } from "@/app/ebay/callback/callback-params";
import {
  getEbayAppConfig,
  missingEbayAppEnvVars,
  type EbayAppConfig,
} from "@/lib/config/server";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
import { requireServerUser } from "@/lib/supabase/server";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import { jsonError, jsonOk } from "@/server/http";
import { resolveEbaySellerConfigForUser } from "@/server/providers";

const OAUTH_STATE_COOKIE_PATH = "/ebay/callback";

export function errorResult(error: unknown): string {
  return error instanceof AppError ? error.code : "failed";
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

export function setEbayOAuthStateCookie(
  response: NextResponse,
  request: Request,
  value: string,
  maxAge = 600,
): void {
  response.cookies.set(EBAY_OAUTH_STATE_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" || request.url.startsWith("https://"),
    path: OAUTH_STATE_COOKIE_PATH,
    maxAge,
  });
}

export function requireEbayEnvironment(appConfig: EbayAppConfig): void {
  if (!appConfig.environmentConfigured) {
    throw new ProviderNotConfiguredError(
      `eBay seller connection is not configured. ${appConfig.environmentIssue ?? "EBAY_API_ENV is required and must be sandbox or production."}`,
    );
  }
}

export function requireEbayConnectionConfig(appConfig: EbayAppConfig): void {
  requireEbayEnvironment(appConfig);
  const missing = missingEbayAppEnvVars(appConfig);
  if (missing.length > 0) {
    throw new ProviderNotConfiguredError(
      `eBay seller connection is not configured for the ${appConfig.environment} environment. Add the missing server settings: ${missing.join(", ")}.`,
    );
  }
}

export async function runEbayConnectionAction<T>(
  request: Request,
  event: string,
  action: (context: {
    supabase: SupabaseClient;
    userId: string;
    appConfig: EbayAppConfig;
  }) => Promise<T>,
): Promise<NextResponse> {
  const requestId = resolveRequestId(request);
  let userId: string | undefined;
  try {
    const { supabase, user } = await requireServerUser();
    userId = user.id;
    const appConfig = getEbayAppConfig();
    const data = await action({ supabase, userId, appConfig });
    logAuditEvent(event, { requestId, userId, result: "success" });
    return jsonOk(data);
  } catch (error) {
    logAuditEvent(event, {
      requestId,
      userId: userId ?? null,
      result: errorResult(error),
    });
    return noStoreError(error);
  }
}

export async function resolveEbaySellerContext() {
  const auth = await requireServerUser();
  const config = await resolveEbaySellerConfigForUser(auth.supabase, auth.user);
  return { ...auth, config };
}

export function normalizeListingId(raw: string): string {
  const id = raw.trim();
  if (!/^\d{8,20}$/.test(id)) {
    throw new AppError("Invalid eBay listing ID.", {
      code: "EBAY_LISTING_ID_INVALID",
      status: 400,
    });
  }
  return id;
}
