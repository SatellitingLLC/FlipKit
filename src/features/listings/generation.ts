import { conditionGradeMeta } from "@/features/condition/types";
import { detectDemoProfile } from "@/features/demo/demo-catalog";
import type { InventoryItem } from "@/features/inventory/types";
import { buildPackage, hasShippingMeasurements } from "@/features/shipping/service";
import { ValidationError } from "@/lib/errors";
import type {
  ListingDraft,
  ListingGenerationInput,
  ListingGenerationProvider,
  ListingPackage,
  ListingReadinessCheck,
  ListingSpecific,
} from "./types";

export const MAX_LISTING_TITLE_LENGTH = 80;
export const MIN_DESCRIPTION_LENGTH = 80;
export const MAX_LISTING_DESCRIPTION_LENGTH = 20_000;
export const MAX_CONDITION_DESCRIPTION_LENGTH = 1000;
export const MAX_RETURNS_LENGTH = 1000;
export const MAX_SPECIFIC_NAME_LENGTH = 65;
export const MAX_SPECIFIC_VALUE_LENGTH = 300;
export const MAX_ITEM_SPECIFICS = 30;
export const MAX_KEYWORD_LENGTH = 60;
export const MAX_KEYWORDS = 30;
export const MAX_LISTING_QUANTITY = 99;
export const MISSING_LISTING_PACKAGE_MESSAGE =
  "Shipping measurements are missing. Add packed weight and package dimensions in the Shipping tab before generating a listing draft.";

/**
 * Copies only the allowlisted listing context from an inventory item. Internal
 * notes, costs, acquisition details, location, research, and publication are excluded.
 */
export function toListingGenerationInput(
  item: ListingGenerationInput,
): ListingGenerationInput {
  return {
    title: item.title,
    brand: item.brand,
    model: item.model,
    category: item.category,
    description: item.description,
    conditionGrade: item.conditionGrade,
    conditionScore: item.conditionScore,
    conditionSummary: item.conditionSummary,
    defects: [...item.defects],
    tags: [...item.tags],
    quantity: item.quantity,
    weightOz: item.weightOz,
    dimensions: item.dimensions ? { ...item.dimensions } : null,
    fragile: item.fragile,
    aiAnalysis: item.aiAnalysis
      ? {
          attributes: { ...item.aiAnalysis.attributes },
          keywords: [...item.aiAnalysis.keywords],
          condition: { positives: [...item.aiAnalysis.condition.positives] },
        }
      : null,
    listingPriceCents: item.listingPriceCents,
    targetPriceCents: item.targetPriceCents,
    pricing: item.pricing ? { recommendedCents: item.pricing.recommendedCents } : null,
    researchMedianCents:
      item.researchMedianCents ?? item.research?.stats.medianCents ?? null,
    shipping: item.shipping
      ? {
          package: {
            type: item.shipping.package.type,
            label: item.shipping.package.label,
            lengthIn: item.shipping.package.lengthIn,
            widthIn: item.shipping.package.widthIn,
            heightIn: item.shipping.package.heightIn,
            weightOz: item.shipping.package.weightOz,
            fragile: item.shipping.package.fragile,
          },
          recommendedServiceId: item.shipping.recommendedServiceId,
          recommendedCostCents: item.shipping.recommendedCostCents,
          freeShippingSuggested: item.shipping.freeShippingSuggested,
        }
      : null,
  };
}

export function truncateTitle(title: string, max = MAX_LISTING_TITLE_LENGTH): string {
  const normalized = title.replace(/\s+/g, " ").trim();
  if (normalized.length <= max) return normalized;
  const sliced = normalized.slice(0, max + 1);
  const lastSpace = sliced.lastIndexOf(" ");
  if (lastSpace >= max * 0.6) return sliced.slice(0, lastSpace).trim();
  return normalized.slice(0, max).trim();
}

export function normalizeListingQuantity(quantity: number): number {
  const normalized = Number.isFinite(quantity) ? Math.trunc(quantity) : 1;
  return Math.min(MAX_LISTING_QUANTITY, Math.max(1, normalized));
}

export function normalizeNonNegativeCents(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

export function normalizeListingSpecifics(
  entries: readonly ListingSpecific[],
  limit = MAX_ITEM_SPECIFICS,
): ListingSpecific[] {
  const seen = new Set<string>();
  const normalized: ListingSpecific[] = [];
  for (const entry of entries) {
    if (normalized.length >= limit) break;
    const name = entry.name.trim().slice(0, MAX_SPECIFIC_NAME_LENGTH);
    const value = entry.value.trim().slice(0, MAX_SPECIFIC_VALUE_LENGTH);
    const key = name.toLowerCase();
    if (!name || !value || seen.has(key)) continue;
    seen.add(key);
    normalized.push({ name, value });
  }
  return normalized;
}

export function normalizeListingKeywords(
  values: readonly string[],
  limit = MAX_KEYWORDS,
): string[] {
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const raw of values) {
    if (keywords.length >= limit) break;
    const keyword = raw.trim().slice(0, MAX_KEYWORD_LENGTH);
    const key = keyword.toLowerCase();
    if (!keyword || seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
  }
  return keywords;
}

export function listingPriceForItem(item: ListingGenerationInput): number {
  const candidates = [
    item.listingPriceCents,
    item.targetPriceCents,
    item.pricing?.recommendedCents,
    item.researchMedianCents ?? item.research?.stats.medianCents ?? null,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "number" || !Number.isFinite(candidate)) continue;
    const cents = Math.round(candidate);
    if (cents > 0) return cents;
  }
  return 1999;
}

export function defaultListingPackage(
  item: ListingGenerationInput,
  options?: { allowDemoFallback?: boolean },
): ListingPackage {
  if (item.shipping) {
    const p = item.shipping.package;
    return {
      type: p.type,
      label: p.label,
      lengthIn: p.lengthIn,
      widthIn: p.widthIn,
      heightIn: p.heightIn,
      weightOz: p.weightOz,
    };
  }
  if (
    hasShippingMeasurements({ weightOz: item.weightOz, dimensions: item.dimensions }) &&
    item.weightOz !== null &&
    item.dimensions !== null
  ) {
    const p = buildPackage({
      title: item.title,
      category: item.category,
      conditionGrade: item.conditionGrade,
      listingPriceCents: item.listingPriceCents,
      weightOz: item.weightOz,
      dimensions: item.dimensions,
      fragile: item.fragile,
    });
    return {
      type: p.type,
      label: p.label,
      lengthIn: p.lengthIn,
      widthIn: p.widthIn,
      heightIn: p.heightIn,
      weightOz: p.weightOz,
    };
  }
  if (!options?.allowDemoFallback) {
    throw new ValidationError(MISSING_LISTING_PACKAGE_MESSAGE);
  }
  // Demo writer only: a deterministic demo-profile package for labeled demo drafts.
  const profile = detectDemoProfile(`${item.title} ${item.category}`);
  const p = profile.shipping;
  return {
    type: p.type,
    label: p.label,
    lengthIn: p.lengthIn,
    widthIn: p.widthIn,
    heightIn: p.heightIn,
    weightOz: item.weightOz ?? p.weightOz,
  };
}

export function buildItemSpecifics(item: ListingGenerationInput): ListingSpecific[] {
  const specifics: ListingSpecific[] = [];
  const seen = new Set<string>();
  const add = (name: string, value: string | undefined | null) => {
    const key = name.trim().slice(0, MAX_SPECIFIC_NAME_LENGTH);
    const normalized = (value ?? "").trim().slice(0, MAX_SPECIFIC_VALUE_LENGTH);
    if (!key || !normalized || seen.has(key.toLowerCase())) return;
    if (["unknown", "n/a", "none"].includes(normalized.toLowerCase())) return;
    seen.add(key.toLowerCase());
    specifics.push({ name: key, value: normalized });
  };

  add("Brand", item.brand);
  add("Model", item.model);
  if (item.aiAnalysis) {
    for (const [name, value] of Object.entries(item.aiAnalysis.attributes))
      add(name, value);
  }
  add("Condition", conditionGradeMeta[item.conditionGrade].label);
  add("Type", item.category.split(">").pop()?.trim());
  return specifics.slice(0, 16);
}

export function buildListingDescription(
  item: ListingGenerationInput,
  specifics: ListingSpecific[],
): string {
  const grade = conditionGradeMeta[item.conditionGrade];
  // Internal condition notes are private to the seller and never enter public copy.
  const conditionLine = item.conditionSummary.trim();
  const defects =
    item.defects.length > 0
      ? item.defects.map((d) => `• ${d}`).join("\n")
      : "• No major flaws noted beyond normal wear.";
  const positives = item.aiAnalysis?.condition.positives ?? [];
  const positivesBlock =
    positives.length > 0 ? `\n${positives.map((p) => `• ${p}`).join("\n")}` : "";
  const details = specifics.map((s) => `• ${s.name}: ${s.value}`).join("\n");
  const shipping = item.shipping;
  const shipLine = shipping?.freeShippingSuggested
    ? "Free shipping within the contiguous United States."
    : "Shipping calculated at checkout. Ships with tracking.";
  const description =
    item.description.trim() ||
    "Pre-owned item in used condition. Please review all photos for details.";

  return `${description}

CONDITION
${conditionLine || grade.description}
${grade.label} — rated ${item.conditionScore}/10.
${item.defects.length > 0 ? "Flaws noted:" : "Flaws:"}
${defects}${positivesBlock}

DETAILS
${details || `• Type: ${item.category}`}

SHIPPING
${shipLine} Packed carefully and typically shipped within 2 business days.

RETURNS
30-day returns accepted. Buyer pays return shipping unless the item arrives not as described.

Please review all photos and message with any questions before purchase.`;
}

/**
 * Deterministic demo listing writer. Uses the item's current fields, analysis, and
 * pricing snapshot; it never calls an external AI service.
 */
export class DemoListingGenerationProvider implements ListingGenerationProvider {
  readonly id = "demo";
  readonly label = "Demo listing writer";
  readonly demo = true;

  async generate(item: ListingGenerationInput): Promise<ListingDraft> {
    return buildDemoListing(item);
  }
}

export const demoListingGenerationProvider = new DemoListingGenerationProvider();

export function buildDemoListing(
  item: ListingGenerationInput,
  now = new Date(),
): ListingDraft {
  const timestamp = now.toISOString();
  const profile = detectDemoProfile(`${item.title} ${item.category}`);
  const title = truncateTitle(item.title) || truncateTitle(profile.title);
  const specifics = buildItemSpecifics(item);
  const description = buildListingDescription(item, specifics)
    .trim()
    .slice(0, MAX_LISTING_DESCRIPTION_LENGTH);
  const condition = conditionGradeMeta[item.conditionGrade];
  const priceCents = listingPriceForItem(item);
  const shipping = item.shipping;
  const pkg = defaultListingPackage(item, { allowDemoFallback: true });
  const freeShipping = shipping?.freeShippingSuggested ?? priceCents >= 5000;
  const shippingCostCents = normalizeNonNegativeCents(shipping?.recommendedCostCents);
  const keywords = normalizeListingKeywords(
    [
      ...(item.aiAnalysis?.keywords ?? []),
      ...item.tags,
      ...title
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 3 && !["with", "from", "that", "this"].includes(w)),
    ],
    13,
  );

  const flaws =
    item.defects.length > 0
      ? ` Noted flaws: ${item.defects.join("; ")}.`
      : " No major flaws noted beyond light wear.";
  const conditionDescription =
    `${condition.label} condition (${item.conditionScore}/10). ${item.conditionSummary || condition.description}${flaws}`
      .trim()
      .slice(0, MAX_CONDITION_DESCRIPTION_LENGTH);

  return {
    source: "demo",
    demo: true,
    generatedAt: timestamp,
    updatedAt: timestamp,
    title,
    description,
    categoryPath: item.category || profile.category,
    categoryId: "",
    conditionGrade: item.conditionGrade,
    conditionDescription,
    priceCents,
    currency: "USD",
    quantity: normalizeListingQuantity(item.quantity),
    itemSpecifics: specifics,
    keywords,
    shippingStrategy: freeShipping ? "free_shipping" : "buyer_pays",
    shippingCostCents,
    returns:
      "30-day returns accepted. Buyer pays return shipping unless the item arrives not as described.".slice(
        0,
        MAX_RETURNS_LENGTH,
      ),
    package: pkg,
    status:
      title.length > 0 && description.length >= MIN_DESCRIPTION_LENGTH && priceCents > 0
        ? "ready"
        : "draft",
    disclaimer:
      "Draft written by FlipKit's deterministic demo writer. Review every claim, measurement, and policy before publishing.",
  };
}

export function checkListingReadiness(
  item: InventoryItem,
  hasPhotos: boolean,
): ListingReadinessCheck[] {
  const listing = item.listing;
  const title = (listing?.title ?? item.title).trim();
  const description = (listing?.description ?? "").trim();
  const price =
    listing?.priceCents ?? item.listingPriceCents ?? item.targetPriceCents ?? 0;
  const categoryId = (listing?.categoryId ?? "").trim();
  const categoryPath = (listing?.categoryPath ?? item.category).trim();
  return [
    {
      id: "photos",
      label: "At least one photo",
      passed: hasPhotos,
      requiredFor: "draft",
      hint: "Add a clear cover photo in the Photos tab.",
    },
    {
      id: "title",
      label: "Title is 80 characters or fewer",
      passed: title.length > 0 && title.length <= MAX_LISTING_TITLE_LENGTH,
      requiredFor: "draft",
      hint: "Keep the title concise and include brand, model, and key details.",
    },
    {
      id: "description",
      label: "Description is at least 80 characters",
      passed: description.length >= MIN_DESCRIPTION_LENGTH,
      requiredFor: "draft",
      hint: "Describe condition, what's included, and shipping.",
    },
    {
      id: "price",
      label: "Price is set",
      passed: price > 0,
      requiredFor: "draft",
      hint: "Set an asking price in Research & price or the listing editor.",
    },
    {
      id: "category",
      label: "Category path is set",
      passed: categoryPath.length > 0,
      requiredFor: "draft",
      hint: "Choose a category that fits the item.",
    },
    {
      id: "categoryId",
      label: "eBay category ID for live publishing",
      passed: /^\d+$/.test(categoryId),
      requiredFor: "live",
      hint: "Enter the numeric category ID from eBay's category lookup before publishing live.",
    },
    {
      id: "shipping",
      label: "Package and shipping plan are ready",
      passed: Boolean(item.shipping?.package),
      requiredFor: "live",
      hint: "Review packaging and shipping estimates in the Shipping tab.",
    },
    {
      id: "publicPhotos",
      label: "Marketplace-ready photos",
      passed: hasPhotos,
      requiredFor: "live",
      hint: "Live publishing needs at least one photo hosted in Supabase Storage.",
    },
  ];
}

export function draftReadyForPublish(
  item: InventoryItem,
  hasPhotos: boolean,
  mode: "demo" | "live",
): boolean {
  const checks = checkListingReadiness(item, hasPhotos);
  const required = checks.filter((check) => check.requiredFor === "draft");
  if (mode === "live") {
    // Live publishing additionally enforces a numeric category ID and a shipping plan;
    // the presence of photos hosted in Supabase Storage is verified server-side at publish time.
    required.push(
      ...checks.filter(
        (check) => check.requiredFor === "live" && check.id !== "publicPhotos",
      ),
    );
  }
  return required.every((check) => check.passed);
}
