import { connection } from "next/server";
import {
  resolveEbaySellerContext,
  withEbayReconnectMarking,
} from "@/app/api/ebay/_seller-route";
import { toListingSummary } from "@/features/ebay/listing-summary";
import { jsonError, jsonOk } from "@/server/http";
import { listAllActiveListings } from "@/server/ebay/listing-service";

export async function GET() {
  // Read per request; connection() must stay outside the error boundary so Next can handle prerender bailout.
  await connection();
  try {
    const seller = await resolveEbaySellerContext();
    const { listings, total } = await withEbayReconnectMarking(seller, () =>
      listAllActiveListings(seller.config),
    );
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
