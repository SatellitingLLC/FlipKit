import type { MarketResearchProvider } from "@/features/research/types";
import { AppError } from "@/lib/errors";
import { requireServerUser } from "@/lib/supabase/server";
import { assertAuthorizedEbaySeller } from "@/server/ebay/authorization";
import { generateEbayListingEditDraft } from "@/server/ebay/ai-edit-service";
import { getEbayListingDetail } from "@/server/ebay/listing-service";
import { jsonError, jsonOk } from "@/server/http";
import {
  resolveEbayListingConfig,
  resolveListingRevisionProvider,
  resolveResearchProvider,
} from "@/server/providers";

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

export async function POST(_request: Request, context: Context) {
  try {
    const { user } = await requireServerUser();
    assertAuthorizedEbaySeller(user);
    const config = resolveEbayListingConfig();
    const listingId = normalizeListingId((await context.params).listingId);
    const listing = await getEbayListingDetail(config, listingId);
    const revision = resolveListingRevisionProvider();
    let research: MarketResearchProvider | null = null;
    try {
      research = resolveResearchProvider();
    } catch {
      // Pricing is optional for a refresh draft; the AI edit service records a warning and keeps the price.
      research = null;
    }
    const draft = await generateEbayListingEditDraft({ listing, revision, research });
    return jsonOk({ draft });
  } catch (error) {
    return jsonError(error);
  }
}
