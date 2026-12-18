import { conditionGradeMeta } from "@/features/condition/types";
import type { InventoryItem } from "@/features/inventory/types";
import { detectDemoProfile } from "@/features/demo/demo-catalog";
import type {
  ListingDraft,
  ListingGenerationProvider,
  ListingPackage,
  ListingReadinessCheck,
  ListingSpecific,
} from "./types";

export const MAX_LISTING_TITLE_LENGTH = 80;
export const MIN_DESCRIPTION_LENGTH = 80;

export function truncateTitle(title: string, max = MAX_LISTING_TITLE_LENGTH): string {
  const normalized = title.replace(/\s+/g, " ").trim();
  if (normalized.length <= max) return normalized;
  const sliced = normalized.slice(0, max + 1);
  const lastSpace = sliced.lastIndexOf(" ");
  if (lastSpace >= max * 0.6) return sliced.slice(0, lastSpace).trim();
  return normalized.slice(0, max).trim();
}

export function listingPriceForItem(item: InventoryItem): number {
  return (
    item.listingPriceCents ??
    item.targetPriceCents ??
    item.pricing?.recommendedCents ??
    item.research?.stats.medianCents ??
    1999
  );
}

export function defaultListingPackage(item: InventoryItem): ListingPackage {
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

export function buildItemSpecifics(item: InventoryItem): ListingSpecific[] {
  const specifics: ListingSpecific[] = [];
  const seen = new Set<string>();
  const add = (name: string, value: string | undefined | null) => {
    const key = name.trim();
    const normalized = (value ?? "").trim();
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
  item: InventoryItem,
  specifics: ListingSpecific[],
): string {
  const grade = conditionGradeMeta[item.conditionGrade];
  const conditionLine = [item.conditionSummary, item.conditionNotes]
    .filter(Boolean)
    .join(" ");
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
 * Deterministic local listing writer. Uses the item's current fields, analysis, and
 * pricing snapshot; it never calls an external AI service.
 */
export class DemoListingGenerationProvider implements ListingGenerationProvider {
  readonly id = "demo";
  readonly label = "Demo listing writer";
  readonly demo = true;

  async generate(item: InventoryItem): Promise<ListingDraft> {
    return buildDemoListing(item);
  }
}

export const demoListingGenerationProvider = new DemoListingGenerationProvider();

export function buildDemoListing(item: InventoryItem, now = new Date()): ListingDraft {
  const timestamp = now.toISOString();
  const profile = detectDemoProfile(`${item.title} ${item.category}`);
  const title = truncateTitle(item.title || profile.title);
  const specifics = buildItemSpecifics(item);
  const description = buildListingDescription(item, specifics);
  const condition = conditionGradeMeta[item.conditionGrade];
  const priceCents = listingPriceForItem(item);
  const shipping = item.shipping;
  const pkg = defaultListingPackage(item);
  const freeShipping = shipping?.freeShippingSuggested ?? priceCents >= 5000;
  const shippingCostCents = shipping?.recommendedCostCents ?? 0;
  const keywords = Array.from(
    new Set([
      ...(item.aiAnalysis?.keywords ?? []),
      ...item.tags,
      ...title
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 3 && !["with", "from", "that", "this"].includes(w)),
    ]),
  ).slice(0, 13);

  const flaws =
    item.defects.length > 0
      ? ` Noted flaws: ${item.defects.join("; ")}.`
      : " No major flaws noted beyond light wear.";
  const conditionDescription =
    `${condition.label} condition (${item.conditionScore}/10). ${item.conditionSummary || condition.description}${flaws}`.trim();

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
    quantity: Math.max(1, item.quantity || 1),
    itemSpecifics: specifics,
    keywords,
    shippingStrategy: freeShipping ? "free_shipping" : "buyer_pays",
    shippingCostCents,
    returns:
      "30-day returns accepted. Buyer pays return shipping unless the item arrives not as described.",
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
