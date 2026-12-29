import {
  requireEbayConnectionConfig,
  runEbayConnectionAction,
} from "@/app/ebay/_route-helpers";
import { ebayMerchantLocationAddressSchema } from "@/lib/schemas";
import { createEbayMerchantLocation } from "@/server/ebay/connection";
import { parseJsonBody } from "@/server/http";

export async function POST(request: Request) {
  return runEbayConnectionAction(
    request,
    "ebay.connection.location",
    async ({ supabase, userId, appConfig }) => {
      const address = await parseJsonBody(request, ebayMerchantLocationAddressSchema);
      requireEbayConnectionConfig(appConfig);
      return createEbayMerchantLocation({ supabase, userId, appConfig, address });
    },
  );
}
