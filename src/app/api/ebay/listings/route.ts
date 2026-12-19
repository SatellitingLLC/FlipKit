import { connection } from "next/server";
import { toListingSummary } from "@/features/ebay/demo-gateway";
import { jsonError, jsonOk } from "@/server/http";
import { assertAuthorizedEbaySeller } from "@/server/ebay/authorization";
import { listAllActiveListings } from "@/server/ebay/listing-service";
import { resolveEbayListingConfig } from "@/server/providers";
import { requireServerUser } from "@/lib/supabase/server";

export async function GET() {
  // Read per request; connection() must stay outside the error boundary so Next can handle prerender bailout.
  await connection();
  try {
    const { user } = await requireServerUser();
    assertAuthorizedEbaySeller(user);
    const config = resolveEbayListingConfig();
    const { listings, total } = await listAllActiveListings(config);
    return jsonOk({
      listings: listings.map(toListingSummary),
      total,
      source: "ebay",
      demo: false,
      fetchedAt: new Date().toISOString(),
      note: "All active listings on your eBay seller account, including listings created directly on eBay. FlipKit-created listings carry an FK- SKU.",
    });
  } catch (error) {
    return jsonError(error);
  }
}
