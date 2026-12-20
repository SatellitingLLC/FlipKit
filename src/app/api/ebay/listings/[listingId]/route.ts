import { connection } from "next/server";
import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";
import { AppError } from "@/lib/errors";
import { requireServerUser } from "@/lib/supabase/server";
import { ebayReviseRequestSchema } from "@/lib/schemas";
import { assertAuthorizedEbaySeller } from "@/server/ebay/authorization";
import {
  endEbayListing,
  getEbayListingDetail,
  reviseEbayListing,
} from "@/server/ebay/listing-service";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";
import { resolveEbayListingConfig } from "@/server/providers";

type Context = { params: Promise<{ listingId: string }> };

function normalizeListingId(raw: string): string {
  const id = raw.trim();
  if (!/^\d{8,20}$/.test(id)) {
    throw new AppError("Invalid eBay listing ID.", {
      code: "EBAY_LISTING_ID_INVALID",
      status: 400,
    });
  }
  return id;
}

export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    const { user } = await requireServerUser();
    assertAuthorizedEbaySeller(user);
    const config = resolveEbayListingConfig();
    const listingId = normalizeListingId((await context.params).listingId);
    const listing = await getEbayListingDetail(config, listingId);
    return jsonOk({ listing });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const { user } = await requireServerUser();
    assertAuthorizedEbaySeller(user);
    const config = resolveEbayListingConfig();
    const listingId = normalizeListingId((await context.params).listingId);
    const body = await parseJsonBody(request, ebayReviseRequestSchema);
    const listing = await reviseEbayListing(config, listingId, body.patch);
    return jsonOk({ listing });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const { supabase, user } = await requireServerUser();
    assertAuthorizedEbaySeller(user);
    const config = resolveEbayListingConfig();
    const listingId = normalizeListingId((await context.params).listingId);
    const result = await endEbayListing(config, listingId);

    // Reconcile the seller's own FlipKit inventory items so ending a live listing
    // does not leave an item looking stuck as "listed" or block a future republish.
    const inventory = new SupabaseInventoryRepository(supabase);
    const items = await inventory.list(user.id);
    const reconciledItemIds: string[] = [];
    for (const item of items) {
      const publication = item.publication;
      if (
        !publication ||
        publication.marketplace !== "ebay" ||
        publication.mode !== "live" ||
        publication.status !== "published" ||
        publication.externalId !== listingId
      ) {
        continue;
      }
      const nextStatus = item.status === "listed" ? "ready" : item.status;
      await inventory.update(user.id, item.id, {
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
