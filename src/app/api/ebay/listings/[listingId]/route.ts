import { connection } from "next/server";
import {
  normalizeListingId,
  resolveEbaySellerContext,
  withEbayReconnectMarking,
} from "@/app/api/ebay/_seller-route";
import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";
import { ebayReviseRequestSchema } from "@/lib/schemas";
import {
  endEbayListing,
  getEbayListingDetail,
  reviseEbayListing,
} from "@/server/ebay/listing-service";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";

type Context = { params: Promise<{ listingId: string }> };

export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    const seller = await resolveEbaySellerContext();
    const listingId = normalizeListingId((await context.params).listingId);
    const listing = await withEbayReconnectMarking(seller, () =>
      getEbayListingDetail(seller.config, listingId),
    );
    return jsonOk({ listing });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const seller = await resolveEbaySellerContext();
    const listingId = normalizeListingId((await context.params).listingId);
    const body = await parseJsonBody(request, ebayReviseRequestSchema);
    const listing = await withEbayReconnectMarking(seller, () =>
      reviseEbayListing(seller.config, listingId, body.patch),
    );
    return jsonOk({ listing });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const seller = await resolveEbaySellerContext();
    const listingId = normalizeListingId((await context.params).listingId);
    const result = await withEbayReconnectMarking(seller, () =>
      endEbayListing(seller.config, listingId),
    );

    // Reconcile the seller's own FlipKit inventory items so ending a live listing
    // does not leave an item looking stuck as "listed" or block a future republish.
    const inventory = new SupabaseInventoryRepository(seller.supabase);
    const items = await inventory.list(seller.user.id);
    const reconciledItemIds: string[] = [];
    for (const item of items) {
      const publication = item.publication;
      if (
        !publication ||
        publication.marketplace !== "ebay" ||
        publication.status !== "published" ||
        publication.externalId !== listingId
      ) {
        continue;
      }
      const nextStatus = item.status === "listed" ? "ready" : item.status;
      await inventory.update(seller.user.id, item.id, {
        publication: {
          ...publication,
          status: "ended",
          endedAt: result.endedAt,
          message: `Ended eBay listing ${listingId} on ${result.endedAt}. You can publish this item again when ready.`,
          error: null,
          publishClaim: null,
        },
        status: nextStatus,
      });
      reconciledItemIds.push(item.id);
    }
    return jsonOk({ result, reconciledItemIds });
  } catch (error) {
    return jsonError(error);
  }
}
