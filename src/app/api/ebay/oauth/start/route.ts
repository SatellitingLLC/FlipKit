import { randomBytes } from "node:crypto";
import { connection } from "next/server";
import {
  errorResult,
  isEbayOAuthConfigured,
  noStoreError,
  noStoreRedirect,
  setEbayOAuthStateCookie,
} from "@/app/ebay/_route-helpers";
import {
  ebayOutcomeUrl,
  sanitizeEbayReturnTo,
} from "@/app/ebay/callback/callback-params";
import { getEbayAppConfig } from "@/lib/config/server";
import { requireServerUser } from "@/lib/supabase/server";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import { signEbayOAuthState } from "@/server/ebay/connection-crypto";
import { buildEbayConsentUrl } from "@/server/ebay/oauth";

const OAUTH_STATE_COOKIE_MAX_AGE_SECONDS = 600;

/**
 * Starts the in-app eBay seller OAuth flow. Requires a signed-in FlipKit user,
 * stores a signed state token in an HttpOnly callback-scoped cookie, and
 * redirects to the environment-specific eBay consent URL.
 */
export async function GET(request: Request) {
  // Read per request; connection() must stay outside the error boundary so Next can handle prerender bailout.
  await connection();
  const requestId = resolveRequestId(request);
  const url = new URL(request.url);
  const returnTo = sanitizeEbayReturnTo(url.searchParams.get("next"));
  let userId: string | undefined;

  try {
    const { user } = await requireServerUser();
    userId = user.id;
    const appConfig = getEbayAppConfig();
    if (!isEbayOAuthConfigured(appConfig)) {
      logAuditEvent("ebay.connection.oauth_start", {
        requestId,
        userId,
        result: "config_missing",
      });
      return noStoreRedirect(ebayOutcomeUrl(url.origin, returnTo, "config_missing"));
    }

    const state = randomBytes(32).toString("base64url");
    const stateToken = signEbayOAuthState({
      state,
      userId: user.id,
      environment: appConfig.environment,
      returnTo,
      clientSecret: appConfig.clientSecret,
    });
    const consentUrl = buildEbayConsentUrl({
      appConfig,
      state,
      prompt: "login",
    });

    const response = noStoreRedirect(consentUrl, 302);
    setEbayOAuthStateCookie(
      response,
      request,
      stateToken,
      OAUTH_STATE_COOKIE_MAX_AGE_SECONDS,
    );
    logAuditEvent("ebay.connection.oauth_start", {
      requestId,
      userId,
      result: "redirect",
    });
    return response;
  } catch (error) {
    logAuditEvent("ebay.connection.oauth_start", {
      requestId,
      userId: userId ?? null,
      result: errorResult(error),
    });
    if (!userId) return noStoreError(error);
    return noStoreRedirect(ebayOutcomeUrl(url.origin, returnTo, "error"));
  }
}
