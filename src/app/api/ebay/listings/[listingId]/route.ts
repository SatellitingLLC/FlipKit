import { connection } from "next/server";
import { normalizeListingId, resolveEbaySellerContext } from "@/app/ebay/_route-helpers";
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
    const { config } = await resolveEbaySellerContext();
    const listingId = normalizeListingId((await context.params).listingId);
    return jsonOk({ listing: await getEbayListingDetail(config, listingId) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const { config } = await resolveEbaySellerContext();
    const listingId = normalizeListingId((await context.params).listingId);
    const body = await parseJsonBody(request, ebayReviseRequestSchema);
    return jsonOk({
      listing: await reviseEbayListing(config, listingId, body.patch),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const { supabase, user, config } = await resolveEbaySellerContext();
    const listingId = normalizeListingId((await context.params).listingId);
    const result = await endEbayListing(config, listingId);

    // Reconcile FlipKit inventory so an ended listing can be republished.
    const inventory = new SupabaseInventoryRepository(supabase);
    const items = await inventory.list(user.id);
    const reconciledItemIds: string[] = [];
    for (const item of items) {
      const publication = item.publication;
      if (
        publication?.marketplace !== "ebay" ||
        publication.status !== "published" ||
        publication.externalId !== listingId
      ) {
        continue;
      }
      await inventory.update(user.id, item.id, {
        publication: {
          ...publication,
          status: "ended",
          endedAt: result.endedAt,
          message: `Ended eBay listing ${listingId} on ${result.endedAt}. You can publish this item again when ready.`,
          error: null,
          publishClaim: null,
        },
        status: item.status === "listed" ? "ready" : item.status,
      });
      reconciledItemIds.push(item.id);
    }
    return jsonOk({ result, reconciledItemIds });
  } catch (error) {
    return jsonError(error);
  }
}
