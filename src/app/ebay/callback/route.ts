import { connection, type NextRequest, type NextResponse } from "next/server";
import {
  errorResult,
  noStoreRedirect,
  setEbayOAuthStateCookie,
} from "@/app/ebay/_route-helpers";
import { getEbayAppConfig } from "@/lib/config/server";
import { EbayAccountAlreadyLinkedError, ProviderNotConfiguredError } from "@/lib/errors";
import { requireServerUser } from "@/lib/supabase/server";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import {
  completeEbayOAuthConnection,
  verifyEbayOAuthState,
} from "@/server/ebay/connection";
import {
  DEFAULT_EBAY_RETURN_TO,
  EBAY_OAUTH_STATE_COOKIE,
  ebayOutcomeUrl,
  parseEbayCallbackParams,
  sanitizeEbayReturnTo,
} from "./callback-params";

export async function GET(request: NextRequest) {
  // connection() must stay outside the error boundary for Next prerender bailout.
  await connection();
  const requestId = resolveRequestId(request);
  const url = new URL(request.url);
  let userId: string | null = null;

  const clearAndRedirect = (destination: URL | string): NextResponse => {
    const response = noStoreRedirect(destination);
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    setEbayOAuthStateCookie(response, request, "", 0);
    return response;
  };
  const finish = (
    auditResult: string,
    outcome: string,
    returnTo = DEFAULT_EBAY_RETURN_TO,
    extra?: Record<string, string | number | boolean | null>,
  ): NextResponse => {
    logAuditEvent("ebay.connection.connect", {
      requestId,
      userId,
      result: auditResult,
      ...extra,
    });
    return clearAndRedirect(ebayOutcomeUrl(url.origin, returnTo, outcome));
  };

  const appConfig = getEbayAppConfig();
  const clientSecret = appConfig.clientSecret;
  if (!appConfig.oauthConfigured || !clientSecret) {
    return finish("config_missing", "config_missing");
  }

  let auth: Awaited<ReturnType<typeof requireServerUser>>;
  try {
    auth = await requireServerUser();
  } catch (error) {
    if (error instanceof ProviderNotConfiguredError) {
      return finish("config_missing", "config_missing");
    }
    logAuditEvent("ebay.connection.connect", {
      requestId,
      userId: null,
      result: "session_expired",
    });
    const loginUrl = new URL("/login", url.origin);
    loginUrl.searchParams.set("next", "/settings?ebay=session_expired");
    return clearAndRedirect(loginUrl);
  }
  const { supabase, user } = auth;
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
  if (outcome.kind === "declined") return finish("declined", "declined", returnTo);
  if (outcome.kind === "error") {
    return finish("error", "error", returnTo, { reason: outcome.error });
  }
  if (outcome.kind === "missing") {
    return finish("missing_code", "missing_code", returnTo);
  }

  try {
    const discovery = await completeEbayOAuthConnection({
      supabase,
      userId: user.id,
      appConfig,
      code: outcome.code,
    });
    const setupComplete =
      discovery.connection.status === "connected" && discovery.missingFields.length === 0;
    const resultOutcome = setupComplete ? "connected" : "setup";
    return finish("success", resultOutcome, returnTo, { outcome: resultOutcome });
  } catch (error) {
    if (error instanceof EbayAccountAlreadyLinkedError) {
      return finish("already_linked", "already_linked", returnTo);
    }
    return finish(errorResult(error), "error", returnTo);
  }
}
