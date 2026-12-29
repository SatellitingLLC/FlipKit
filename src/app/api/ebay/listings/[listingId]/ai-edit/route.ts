import {
  normalizeListingId,
  resolveEbaySellerContext,
  withEbayReconnectMarking,
} from "@/app/api/ebay/_seller-route";
import type { MarketResearchProvider } from "@/features/research/types";
import { generateEbayListingEditDraft } from "@/server/ebay/ai-edit-service";
import { getEbayListingDetail } from "@/server/ebay/listing-service";
import { jsonError, jsonOk } from "@/server/http";
import {
  resolveListingRevisionProvider,
  resolveResearchProvider,
} from "@/server/providers";

type Context = { params: Promise<{ listingId: string }> };

export async function POST(_request: Request, context: Context) {
  try {
    const seller = await resolveEbaySellerContext();
    const listingId = normalizeListingId((await context.params).listingId);
    const listing = await withEbayReconnectMarking(seller, () =>
      getEbayListingDetail(seller.config, listingId),
    );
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
