import {
  errorResult,
  noStoreError,
  requireEbayConnectionConfig,
} from "@/app/ebay/_route-helpers";
import { getEbayAppConfig } from "@/lib/config/server";
import { ebayMerchantLocationAddressSchema } from "@/lib/schemas";
import { requireServerUser } from "@/lib/supabase/server";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import { createEbayMerchantLocation } from "@/server/ebay/connection-service";
import { jsonOk, parseJsonBody } from "@/server/http";

/** Creates an eBay inventory location, saves it to the connection, and refreshes setup. */
export async function POST(request: Request) {
  const requestId = resolveRequestId(request);
  let userId: string | undefined;
  try {
    const { supabase, user } = await requireServerUser();
    userId = user.id;
    const address = await parseJsonBody(request, ebayMerchantLocationAddressSchema);
    const appConfig = getEbayAppConfig();
    requireEbayConnectionConfig(appConfig);
    const discovery = await createEbayMerchantLocation({
      supabase,
      userId: user.id,
      appConfig,
      address,
    });
    logAuditEvent("ebay.connection.location", {
      requestId,
      userId,
      result: "success",
      status: discovery.status,
    });
    return jsonOk(discovery);
  } catch (error) {
    logAuditEvent("ebay.connection.location", {
      requestId,
      userId: userId ?? null,
      result: errorResult(error),
    });
    return noStoreError(error);
  }
}
