import { randomBytes } from "node:crypto";
import { connection } from "next/server";
import {
  errorResult,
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
import { signEbayOAuthState } from "@/server/ebay/connection";
import { buildEbayConsentUrl } from "@/server/ebay/oauth";

export async function GET(request: Request) {
  // connection() must stay outside the error boundary for Next prerender bailout.
  await connection();
  const requestId = resolveRequestId(request);
  const url = new URL(request.url);
  const returnTo = sanitizeEbayReturnTo(url.searchParams.get("next"));
  let userId: string | undefined;

  try {
    const { user } = await requireServerUser();
    userId = user.id;
    const appConfig = getEbayAppConfig();
    const clientSecret = appConfig.clientSecret;
    if (!appConfig.oauthConfigured || !clientSecret) {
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
      clientSecret,
    });
    const response = noStoreRedirect(
      buildEbayConsentUrl({ appConfig, state, prompt: "login" }),
      302,
    );
    setEbayOAuthStateCookie(response, request, stateToken);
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
    return userId
      ? noStoreRedirect(ebayOutcomeUrl(url.origin, returnTo, "error"))
      : noStoreError(error);
  }
}
