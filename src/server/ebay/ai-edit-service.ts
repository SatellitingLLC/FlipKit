import "server-only";
import {
  assembleEbayEditDraft,
  conditionGradeFromEbayText,
  draftPricingFromRecommendation,
} from "@/features/ebay/edit-draft";
import type {
  EbayListingAiEditDraft,
  EbayListingDetail,
  ListingRevisionProvider,
} from "@/features/ebay/types";
import { calculatePricing } from "@/features/research/pricing";
import type {
  MarketResearchProvider,
  PricingRecommendation,
} from "@/features/research/types";
import { errorMessage } from "@/lib/errors";

export async function generateEbayListingEditDraft(args: {
  listing: EbayListingDetail;
  revision: ListingRevisionProvider;
  research: MarketResearchProvider | null;
  now?: Date;
}): Promise<EbayListingAiEditDraft> {
  const now = args.now ?? new Date();
  const { listing, revision } = args;
  const grade = conditionGradeFromEbayText(
    `${listing.condition ?? ""} ${listing.conditionDescription ?? ""}`,
  );
  const warnings: string[] = [];
  let research = null;
  let pricing: PricingRecommendation | null = null;

  if (args.research) {
    try {
      research = await args.research.research({
        query: listing.title,
        category: listing.categoryPath ?? "",
        conditionGrade: grade,
      });
      pricing = calculatePricing({
        research,
        conditionGrade: grade,
        costBasisCents: 0,
        now,
      });
    } catch (error) {
      warnings.push(
        `FlipKit pricing was skipped because market research was unavailable: ${errorMessage(error)}`,
      );
    }
  } else {
    warnings.push(
      "FlipKit pricing was skipped because market research is not configured. The current price was kept.",
    );
  }

  const draftPricing =
    research && pricing
      ? draftPricingFromRecommendation(listing, research, pricing)
      : null;
  const proposal = await revision.revise({ listing, pricing: draftPricing });
  const source =
    revision.demo || revision.id === "demo"
      ? "demo"
      : revision.id === "openrouter"
        ? "openrouter"
        : "opencode";

  return assembleEbayEditDraft({
    listing,
    proposal,
    research,
    pricing,
    source,
    demo: revision.demo,
    modelLabel: revision.label,
    generatedAt: now,
    warnings,
    disclaimer: revision.demo
      ? "Demo refresh — deterministic copy. No live AI model was called and market data marked demo is synthetic. Review every change before applying."
      : `${revision.label} draft. Review every change before applying — applying revises your live eBay listing.`,
  });
}
