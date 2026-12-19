import { connection } from "next/server";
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
    const { user } = await requireServerUser();
    assertAuthorizedEbaySeller(user);
    const config = resolveEbayListingConfig();
    const listingId = normalizeListingId((await context.params).listingId);
    const result = await endEbayListing(config, listingId);
    return jsonOk({ result });
  } catch (error) {
    return jsonError(error);
  }
}
