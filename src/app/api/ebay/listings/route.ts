import { connection } from "next/server";
import { resolveEbaySellerContext } from "@/app/ebay/_route-helpers";
import { toListingSummary } from "@/features/ebay/listing-summary";
import { listAllActiveListings } from "@/server/ebay/listing-service";
import { jsonError, jsonOk } from "@/server/http";

export async function GET() {
  // connection() must stay outside the error boundary for Next prerender bailout.
  await connection();
  try {
    const { config } = await resolveEbaySellerContext();
    const { listings, total } = await listAllActiveListings(config);
    return jsonOk({
      listings: listings.map(toListingSummary),
      total,
      fetchedAt: new Date().toISOString(),
      note: "All active listings on your eBay seller account, including listings created directly on eBay. FlipKit-created listings carry an FK- SKU.",
    });
  } catch (error) {
    return jsonError(error);
  }
}
