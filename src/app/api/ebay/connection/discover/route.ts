import {
  errorResult,
  noStoreError,
  requireEbayConnectionConfig,
} from "@/app/ebay/_route-helpers";
import { getEbayAppConfig } from "@/lib/config/server";
import { requireServerUser } from "@/lib/supabase/server";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import { refreshEbayConnectionSetup } from "@/server/ebay/connection-service";
import { jsonOk } from "@/server/http";

/** Refreshes selling-policy opt-in, policy lists, and merchant locations from eBay. */
export async function POST(request: Request) {
  const requestId = resolveRequestId(request);
  let userId: string | undefined;
  try {
    const { supabase, user } = await requireServerUser();
    userId = user.id;
    const appConfig = getEbayAppConfig();
    requireEbayConnectionConfig(appConfig);
    const discovery = await refreshEbayConnectionSetup({
      supabase,
      userId: user.id,
      appConfig,
    });
    logAuditEvent("ebay.connection.discover", {
      requestId,
      userId,
      result: "success",
      status: discovery.status,
      missingFields: discovery.missingFields.length,
    });
    return jsonOk(discovery);
  } catch (error) {
    logAuditEvent("ebay.connection.discover", {
      requestId,
      userId: userId ?? null,
      result: errorResult(error),
    });
    return noStoreError(error);
  }
}
