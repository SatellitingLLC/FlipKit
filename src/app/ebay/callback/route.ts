import { connection, type NextRequest, type NextResponse } from "next/server";
import {
  clearEbayOAuthStateCookie,
  errorResult,
  isEbayOAuthConfigured,
  noStoreRedirect,
} from "@/app/ebay/_route-helpers";
import { getEbayAppConfig } from "@/lib/config/server";
import { EbayAccountAlreadyLinkedError, ProviderNotConfiguredError } from "@/lib/errors";
import { requireServerUser } from "@/lib/supabase/server";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import { verifyEbayOAuthState } from "@/server/ebay/connection-crypto";
import { completeEbayOAuthConnection } from "@/server/ebay/connection-service";
import {
  DEFAULT_EBAY_RETURN_TO,
  EBAY_OAUTH_STATE_COOKIE,
  ebayOutcomeUrl,
  parseEbayCallbackParams,
  sanitizeEbayReturnTo,
} from "./callback-params";

function redirectClearingState(request: Request, destination: URL): NextResponse {
  const response = noStoreRedirect(destination);
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  clearEbayOAuthStateCookie(response, request);
  return response;
}

/**
 * eBay OAuth callback. This route is public in the proxy so eBay can reach it,
 * but it validates the signed-in FlipKit user, the signed state cookie bound to
 * that user and active environment, and the echoed state before exchanging the
 * authorization code and persisting the encrypted seller connection.
 */
export async function GET(request: NextRequest) {
  // Read per request; connection() must stay outside the error boundary so Next can handle prerender bailout.
  await connection();
  const requestId = resolveRequestId(request);
  const url = new URL(request.url);
  const origin = url.origin;
  let userId: string | null = null;

  const audit = (
    result: string,
    extra?: Record<string, string | number | boolean | null>,
  ) => {
    logAuditEvent("ebay.connection.connect", {
      requestId,
      userId,
      result,
      ...extra,
    });
  };
  const finish = (
    auditResult: string,
    outcome: string,
    returnTo: string = DEFAULT_EBAY_RETURN_TO,
    extra?: Record<string, string | number | boolean | null>,
  ) => {
    audit(auditResult, extra);
    return redirectClearingState(request, ebayOutcomeUrl(origin, returnTo, outcome));
  };

  const appConfig = getEbayAppConfig();
  if (!isEbayOAuthConfigured(appConfig)) {
    return finish("config_missing", "config_missing");
  }
  const clientSecret = appConfig.clientSecret;

  let authContext: Awaited<ReturnType<typeof requireServerUser>>;
  try {
    authContext = await requireServerUser();
  } catch (error) {
    if (error instanceof ProviderNotConfiguredError) {
      return finish("config_missing", "config_missing");
    }
    audit("session_expired");
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("next", "/settings?ebay=session_expired");
    return redirectClearingState(request, loginUrl);
  }
  const { supabase, user } = authContext;
  userId = user.id;

  const stateToken = request.cookies.get(EBAY_OAUTH_STATE_COOKIE)?.value ?? "";
  const queryState = url.searchParams.get("state")?.trim() ?? "";
  const payload =
    stateToken && queryState
      ? verifyEbayOAuthState(stateToken, {
          clientSecret,
          environment: appConfig.environment,
          userId: user.id,
        })
      : null;
  if (!payload || payload.state !== queryState) {
    return finish("invalid_state", "invalid_state");
  }

  const returnTo = sanitizeEbayReturnTo(payload.returnTo);
  const outcome = parseEbayCallbackParams(url.searchParams);
  if (outcome.kind === "declined") {
    return finish("declined", "declined", returnTo);
  }
  if (outcome.kind === "error") {
    return finish("error", "error", returnTo, { reason: outcome.error });
  }
  if (outcome.kind === "missing") {
    return finish("missing_code", "missing_code", returnTo);
  }

  try {
    const result = await completeEbayOAuthConnection({
      supabase,
      userId: user.id,
      appConfig,
      code: outcome.code,
    });
    const summary = result.discovery?.summary ?? result.summary;
    const missingFields = result.discovery?.missingFields ?? [];
    const setupComplete = summary?.status === "connected" && missingFields.length === 0;
    const resultParam = setupComplete ? "connected" : "setup";
    return finish("success", resultParam, returnTo, { outcome: resultParam });
  } catch (error) {
    if (error instanceof EbayAccountAlreadyLinkedError) {
      return finish("already_linked", "already_linked", returnTo);
    }
    return finish(errorResult(error), "error", returnTo);
  }
}
