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
  MarketResearch,
  MarketResearchProvider,
  MarketResearchStats,
  PricingRecommendation,
} from "@/features/research/types";
import { errorMessage } from "@/lib/errors";

const USD_CURRENCY = "USD";

function currencyLabel(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "unknown";
}

/**
 * Returns a warning when pricing cannot be computed safely for the listing.
 * FlipKit's pricing formula is USD-only and its no-comps fallback is a placeholder,
 * so mismatched currencies and empty/unusable research must fail closed.
 */
function pricingSkipWarning(research: MarketResearch): string | null {
  const researchCurrency: unknown = research.currency;
  if (researchCurrency !== USD_CURRENCY) {
    return `FlipKit pricing was skipped because the market research currency (${currencyLabel(researchCurrency)}) is not USD. The pricing formula only supports USD comparables and the current price was kept.`;
  }

  const comps = Array.isArray(research.comps) ? research.comps : [];
  for (const comp of comps) {
    const compCurrency: unknown = comp.currency;
    if (compCurrency !== USD_CURRENCY) {
      return `FlipKit pricing was skipped because the market research includes non-USD comparables (${currencyLabel(compCurrency)}). The pricing formula only supports USD comparables and the current price was kept.`;
    }
  }

  if (comps.length === 0) {
    return "FlipKit pricing was skipped because market research was unavailable: no comparable listings were returned. The current price was kept.";
  }

  const usableUsdComps = comps.filter((comp) => {
    const priceCents: unknown = comp.priceCents;
    return (
      typeof priceCents === "number" && Number.isFinite(priceCents) && priceCents > 0
    );
  });
  if (usableUsdComps.length === 0) {
    return "FlipKit pricing was skipped because market research was unavailable: no usable USD comparable listings were returned. The current price was kept.";
  }

  const stats = research.stats as MarketResearchStats | undefined;
  if (
    !stats ||
    typeof stats.count !== "number" ||
    !Number.isFinite(stats.count) ||
    stats.count <= 0 ||
    typeof stats.medianCents !== "number" ||
    !Number.isFinite(stats.medianCents) ||
    stats.medianCents <= 0
  ) {
    return "FlipKit pricing was skipped because market research was unavailable: comparable statistics were empty or unusable. The current price was kept.";
  }

  return null;
}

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
  let research: MarketResearch | null = null;
  let pricing: PricingRecommendation | null = null;

  if (!args.research) {
    warnings.push(
      "FlipKit pricing was skipped because market research is not configured. The current price was kept.",
    );
  } else if (listing.currency !== USD_CURRENCY) {
    warnings.push(
      `FlipKit pricing was skipped because the listing currency (${currencyLabel(listing.currency)}) is not USD. The pricing formula only supports USD comparables and the current price was kept.`,
    );
  } else {
    try {
      const fetched = await args.research.research({
        query: listing.title,
        category: listing.categoryPath ?? "",
        conditionGrade: grade,
      });
      const skipWarning = pricingSkipWarning(fetched);
      if (skipWarning) {
        warnings.push(skipWarning);
      } else {
        const calculated = calculatePricing({
          research: fetched,
          conditionGrade: grade,
          costBasisCents: 0,
          now,
        });
        research = fetched;
        pricing = calculated;
      }
    } catch (error) {
      warnings.push(
        `FlipKit pricing was skipped because market research was unavailable: ${errorMessage(error)}`,
      );
    }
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
