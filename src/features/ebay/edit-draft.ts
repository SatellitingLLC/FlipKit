import { conditionGradeMeta, type ConditionGrade } from "@/features/condition/types";
import { truncateTitle } from "@/features/listings/generation";
import type { ListingSpecific } from "@/features/listings/types";
import type { MarketResearch, PricingRecommendation } from "@/features/research/types";
import { formatMoney } from "@/lib/format";
import type {
  EbayDraftPricing,
  EbayDraftSource,
  EbayEditChange,
  EbayListingAiEditDraft,
  EbayListingDetail,
  ListingRevisionProposal,
} from "./types";

export function conditionGradeFromEbayText(
  text: string | null | undefined,
): ConditionGrade {
  const value = (text ?? "").toLowerCase();
  if (
    /\b(brand new|new other|new with|new without|new)\b/.test(value) &&
    !/like new/.test(value)
  ) {
    return "new";
  }
  if (/\b(like new|excellent|refurbished|open box|new other)\b/.test(value))
    return "like_new";
  if (/\b(for parts|not working|parts only|broken|as is)\b/.test(value))
    return "for_parts";
  if (/\b(acceptable|fair|poor|heavy wear|rough)\b/.test(value)) return "fair";
  return "good";
}

export function draftPricingFromRecommendation(
  listing: EbayListingDetail,
  research: MarketResearch,
  pricing: PricingRecommendation,
): EbayDraftPricing {
  return {
    currentCents: listing.priceCents,
    recommendedCents: pricing.recommendedCents,
    quickSaleCents: pricing.quickSaleCents,
    highCents: pricing.highCents,
    suggestedPriceCents:
      listing.format === "fixed_price" ? pricing.recommendedCents : listing.priceCents,
    researchSource: research.source,
    compCount: pricing.compCount,
    conditionMultiplier: pricing.conditionMultiplier,
    rationale: pricing.rationale,
  };
}

function specificsEqual(a: ListingSpecific[], b: ListingSpecific[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (entry, index) =>
      entry.name.trim().toLowerCase() === b[index]?.name.trim().toLowerCase() &&
      entry.value.trim().toLowerCase() === b[index]?.value.trim().toLowerCase(),
  );
}

function formatSpecifics(specifics: ListingSpecific[]): string {
  if (specifics.length === 0) return "No item specifics";
  return specifics.map((entry) => `${entry.name}: ${entry.value}`).join(" · ");
}

function normalizeSpecifics(specifics: ListingSpecific[]): ListingSpecific[] {
  const seen = new Set<string>();
  const output: ListingSpecific[] = [];
  for (const entry of specifics) {
    const name = entry.name.trim().slice(0, 65);
    const value = entry.value.trim().slice(0, 300);
    const key = name.toLowerCase();
    if (!name || !value || seen.has(key)) continue;
    seen.add(key);
    output.push({ name, value });
    if (output.length >= 30) break;
  }
  return output;
}

function buildChanges(
  listing: EbayListingDetail,
  proposed: EbayListingAiEditDraft["proposed"],
  pricing: EbayDraftPricing | null,
): EbayEditChange[] {
  const changes: EbayEditChange[] = [];
  const beforeTitle = listing.title.replace(/\s+/g, " ").trim();
  if (proposed.title !== beforeTitle) {
    changes.push({
      field: "title",
      label: "Title",
      before: beforeTitle,
      after: proposed.title,
      reason:
        proposed.title.length <= 80
          ? "Cleaner, keyword-led title kept within eBay's 80-character limit."
          : "Updated title.",
    });
  }
  const beforeDescription = listing.description.replace(/\r\n/g, "\n").trim();
  if (proposed.description !== beforeDescription) {
    changes.push({
      field: "description",
      label: "Description",
      before: beforeDescription || "(empty)",
      after: proposed.description,
      reason: "Scannable sections for condition, details, shipping, and returns.",
    });
  }
  const beforeCondition = (listing.conditionDescription ?? "").trim();
  if (proposed.conditionDescription !== beforeCondition) {
    changes.push({
      field: "conditionDescription",
      label: "Condition description",
      before: beforeCondition || "(not set)",
      after: proposed.conditionDescription,
      reason: "Makes wear and flaws explicit before purchase.",
    });
  }
  if (!specificsEqual(listing.itemSpecifics, proposed.itemSpecifics)) {
    changes.push({
      field: "itemSpecifics",
      label: "Item specifics",
      before: formatSpecifics(listing.itemSpecifics),
      after: formatSpecifics(proposed.itemSpecifics),
      reason: "Structured specifics help buyers find and compare the item.",
    });
  }
  if (proposed.priceCents !== listing.priceCents) {
    changes.push({
      field: "price",
      label: "Price",
      before: formatMoney(listing.priceCents),
      after: formatMoney(proposed.priceCents),
      reason:
        pricing?.researchSource === "demo"
          ? "Demo comps formula — review before applying."
          : "Condition-adjusted comparable listing formula — review before applying.",
    });
  }
  if (proposed.keywords.length > 0) {
    const beforeKeywords =
      listing.itemSpecifics.find((s) => /keyword|tag/i.test(s.name))?.value ?? "";
    changes.push({
      field: "keywords",
      label: "Search keywords",
      before: beforeKeywords || "(none saved)",
      after: proposed.keywords.join(", "),
      reason: "Reference keywords for titles, descriptions, and future listings.",
    });
  }
  return changes;
}

export function assembleEbayEditDraft(args: {
  listing: EbayListingDetail;
  proposal: ListingRevisionProposal;
  research: MarketResearch | null;
  pricing: PricingRecommendation | null;
  source: Exclude<EbayDraftSource, "manual">;
  demo: boolean;
  modelLabel: string;
  generatedAt?: Date;
  warnings?: string[];
  disclaimer?: string;
}): EbayListingAiEditDraft {
  const { listing, proposal, research, pricing } = args;
  const now = args.generatedAt ?? new Date();
  const draftPricing =
    research && pricing
      ? draftPricingFromRecommendation(listing, research, pricing)
      : null;
  const proposed = {
    title: truncateTitle(proposal.title),
    description: proposal.description.trim(),
    conditionDescription: proposal.conditionDescription.trim().slice(0, 1000),
    itemSpecifics: normalizeSpecifics(proposal.itemSpecifics),
    keywords: Array.from(
      new Set(proposal.keywords.map((k) => k.trim()).filter(Boolean)),
    ).slice(0, 20),
    priceCents: draftPricing?.suggestedPriceCents ?? listing.priceCents,
  };
  return {
    listingId: listing.id,
    generatedAt: now.toISOString(),
    source: args.source,
    demo: args.demo,
    modelLabel: args.modelLabel,
    current: {
      title: listing.title,
      priceCents: listing.priceCents,
      description: listing.description,
      conditionDescription: listing.conditionDescription ?? "",
      itemSpecifics: listing.itemSpecifics,
    },
    proposed,
    changes: buildChanges(listing, proposed, draftPricing),
    pricing: draftPricing,
    summary: proposal.summary.trim(),
    warnings: args.warnings ?? [],
    disclaimer:
      args.disclaimer ??
      "Review every change before applying it to your live eBay listing.",
  };
}

export function buildGenericRevisionProposal(
  listing: EbayListingDetail,
  pricing: EbayDraftPricing | null,
): ListingRevisionProposal {
  const title = truncateTitle(
    listing.title
      .replace(/\s+/g, " ")
      .replace(/\s+[-–—]\s+/g, " — ")
      .trim(),
  );
  const specifics = listing.itemSpecifics.length
    ? listing.itemSpecifics
    : [{ name: "Condition", value: listing.condition ?? "Pre-owned" }];
  const conditionLine =
    listing.conditionDescription?.trim() ||
    `Pre-owned ${listing.condition?.toLowerCase() ?? "used"} condition with light cosmetic wear. Review all photos for details.`;
  const priceLine =
    pricing &&
    listing.format === "fixed_price" &&
    pricing.suggestedPriceCents !== listing.priceCents
      ? `\n\nPRICE\nThe refreshed asking price is based on ${pricing.researchSource === "demo" ? "demo comparable sales" : "active comparable eBay listings"}; see the pricing panel for the full range.`
      : "";
  return {
    title,
    description: `${title}

CONDITION
${conditionLine}

DETAILS
${specifics.map((entry) => `• ${entry.name}: ${entry.value}`).join("\n")}

SHIPPING
Packed carefully and shipped with tracking, typically within 2 business days.

RETURNS
30-day returns accepted. Buyer pays return shipping unless the item arrives not as described.${priceLine}

Please review all photos and message with any questions before purchase.`,
    conditionDescription: conditionLine,
    itemSpecifics: specifics,
    keywords: [],
    summary:
      "Rewrites the rough listing into scannable sections, clarifies condition, and keeps item specifics structured for search.",
  };
}

export function buildManualEbayEditDraft(
  listing: EbayListingDetail,
  now: Date = new Date(),
): EbayListingAiEditDraft {
  const current = {
    title: listing.title,
    priceCents: listing.priceCents,
    description: listing.description,
    conditionDescription: listing.conditionDescription ?? "",
    itemSpecifics: listing.itemSpecifics,
  };
  return {
    listingId: listing.id,
    generatedAt: now.toISOString(),
    source: "manual",
    demo: false,
    modelLabel: "Manual edit",
    current,
    proposed: { ...current, itemSpecifics: [...current.itemSpecifics], keywords: [] },
    changes: [],
    pricing: null,
    summary:
      "Manual edit — change only the fields you want and apply them to the listing.",
    warnings: [],
    disclaimer:
      "Manual edits are sent to eBay only when you confirm and apply them. Nothing changes until then.",
  };
}

/** Converts a final reviewed draft back into the patch sent to the marketplace. */
export function patchFromDraft(
  listing: EbayListingDetail,
  draft: EbayListingAiEditDraft,
  edited: {
    title: string;
    priceCents: number | null;
    description: string;
    conditionDescription: string;
  },
): import("./types").EbayListingPatch {
  const patch: import("./types").EbayListingPatch = {};
  const title = edited.title.trim().slice(0, 80);
  if (title && title !== listing.title) patch.title = title;
  if (edited.description.trim() && edited.description.trim() !== listing.description) {
    patch.description = edited.description.trim();
  }
  const conditionDescription = edited.conditionDescription.trim().slice(0, 1000);
  if (conditionDescription !== (listing.conditionDescription ?? "").trim()) {
    patch.conditionDescription = conditionDescription;
  }
  if (
    listing.format === "fixed_price" &&
    edited.priceCents !== null &&
    edited.priceCents > 0 &&
    edited.priceCents !== listing.priceCents
  ) {
    patch.priceCents = edited.priceCents;
  }
  if (!specificsEqual(listing.itemSpecifics, draft.proposed.itemSpecifics)) {
    patch.itemSpecifics = draft.proposed.itemSpecifics;
  }
  return patch;
}

export function pricingGradeLabel(grade: ConditionGrade): string {
  return conditionGradeMeta[grade].label;
}
