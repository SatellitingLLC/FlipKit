import { normalizeListingId, resolveEbaySellerContext } from "@/app/ebay/_route-helpers";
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
    const { config } = await resolveEbaySellerContext();
    const listingId = normalizeListingId((await context.params).listingId);
    const listing = await getEbayListingDetail(config, listingId);
    const revision = resolveListingRevisionProvider();
    let research: MarketResearchProvider | null = null;
    try {
      research = resolveResearchProvider();
    } catch {
      // Research is optional for a refresh draft; the service records a warning.
      research = null;
    }
    const draft = await generateEbayListingEditDraft({ listing, revision, research });
    return jsonOk({ draft });
  } catch (error) {
    return jsonError(error);
  }
}
