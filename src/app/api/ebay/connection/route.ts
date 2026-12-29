import { connection } from "next/server";
import {
  errorResult,
  noStoreError,
  requireEbayConnectionConfig,
  requireEbayConnectionEnvironment,
} from "@/app/ebay/_route-helpers";
import { isEbayConnectionSetupComplete } from "@/features/ebay/connection-client";
import {
  getAuthorizedEbaySellerUserIds,
  getEbayAppConfig,
  getEbayConfig,
  missingEbayAppEnvVars,
} from "@/lib/config/server";
import { ebayConnectionSetupPatchSchema } from "@/lib/schemas";
import { requireServerUser } from "@/lib/supabase/server";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import { saveEbayConnectionSelections } from "@/server/ebay/connection-service";
import {
  disconnectEbayConnection,
  getEbayConnection,
  toEbayConnectionSummary,
} from "@/server/ebay/connection-store";
import { jsonOk, parseJsonBody } from "@/server/http";

/**
 * Returns the signed-in user's active-environment eBay connection status and
 * client-safe setup summary. Legacy deployment-wide seller credentials are
 * reported only as an eligibility flag for allowlisted users with no row.
 */
export async function GET() {
  // Read per request; connection() must stay outside the error boundary so Next can handle prerender bailout.
  await connection();
  try {
    const { supabase, user } = await requireServerUser();
    const appConfig = getEbayAppConfig();
    const record = appConfig.environmentConfigured
      ? await getEbayConnection(supabase, user.id, appConfig.environment)
      : null;
    const summary = record ? toEbayConnectionSummary(record) : null;

    let legacy = false;
    if (!record) {
      const legacyConfig = getEbayConfig();
      const allowlist = getAuthorizedEbaySellerUserIds();
      legacy = Boolean(
        legacyConfig.environmentConfigured &&
        legacyConfig.refreshToken &&
        allowlist.includes(user.id),
      );
    }

    return jsonOk({
      environment: appConfig.environmentConfigured ? appConfig.environment : null,
      appConfigured: appConfig.oauthConfigured,
      appIssue: appConfig.environmentIssue,
      missingEnvVars: missingEbayAppEnvVars(appConfig, { requireRuName: true }),
      connection: summary,
      legacy,
      setupComplete: isEbayConnectionSetupComplete(summary),
    });
  } catch (error) {
    return noStoreError(error);
  }
}

/** Saves selected eBay business policies and merchant location for the user. */
export async function PATCH(request: Request) {
  const requestId = resolveRequestId(request);
  let userId: string | undefined;
  try {
    const { supabase, user } = await requireServerUser();
    userId = user.id;
    const appConfig = getEbayAppConfig();
    const patch = await parseJsonBody(request, ebayConnectionSetupPatchSchema);
    requireEbayConnectionConfig(appConfig);

    const summary = await saveEbayConnectionSelections({
      supabase,
      userId: user.id,
      appConfig,
      patch,
    });
    const setupComplete = isEbayConnectionSetupComplete(summary);
    logAuditEvent("ebay.connection.update", {
      requestId,
      userId,
      result: "success",
      status: summary.status,
      setupComplete,
    });
    return jsonOk({ connection: summary, setupComplete });
  } catch (error) {
    logAuditEvent("ebay.connection.update", {
      requestId,
      userId: userId ?? null,
      result: errorResult(error),
    });
    return noStoreError(error);
  }
}

/** Disconnects the user's active-environment eBay connection and clears secrets. */
export async function DELETE(request: Request) {
  const requestId = resolveRequestId(request);
  let userId: string | undefined;
  try {
    const { supabase, user } = await requireServerUser();
    userId = user.id;
    const appConfig = getEbayAppConfig();
    requireEbayConnectionEnvironment(appConfig);

    const record = await disconnectEbayConnection(
      supabase,
      user.id,
      appConfig.environment,
    );
    const summary = record ? toEbayConnectionSummary(record) : null;
    logAuditEvent("ebay.connection.disconnect", {
      requestId,
      userId,
      result: "success",
      hadConnection: Boolean(record),
    });
    return jsonOk({ disconnected: true, connection: summary });
  } catch (error) {
    logAuditEvent("ebay.connection.disconnect", {
      requestId,
      userId: userId ?? null,
      result: errorResult(error),
    });
    return noStoreError(error);
  }
}
