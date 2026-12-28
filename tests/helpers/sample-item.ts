import type { AiAnalysis } from "@/features/analysis/types";
import { computeResearchStats } from "@/features/research/pricing";
import type { MarketComp, MarketResearch } from "@/features/research/types";
import { attachResearchAndPricing, attachShipping } from "@/features/inventory/pipeline";
import type { InventoryItem } from "@/features/inventory/types";
import {
  defaultListingPackage,
  normalizeListingKeywords,
  normalizeListingQuantity,
  toListingGenerationInput,
  truncateTitle,
} from "@/features/listings/generation";
import type { ListingDraft } from "@/features/listings/types";
import { generateSku } from "@/lib/ids";

export const SAMPLE_ITEM_IDS = {
  camera: "11111111-1111-4111-8111-111111111111",
  headphones: "22222222-2222-4222-8222-222222222222",
  lamp: "33333333-3333-4333-8333-333333333333",
} as const;

export type SampleSeed = {
  key: keyof typeof SAMPLE_ITEM_IDS;
  id: string;
  slug: string;
  hint: string;
  costBasisCents: number;
  status: InventoryItem["status"];
  skipListing?: boolean;
  daysAgo: number;
};

type FixtureProfile = {
  title: string;
  brand: string;
  model: string;
  category: string;
  description: string;
  conditionSummary: string;
  defects: string[];
  positives: string[];
  attributes: Record<string, string>;
  keywords: string[];
  weightOz: number;
  dimensions: { lengthIn: number; widthIn: number; heightIn: number };
  fragile: boolean;
  compPricesCents: number[];
};

const PROFILES: Record<keyof typeof SAMPLE_ITEM_IDS, FixtureProfile> = {
  camera: {
    title: "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
    brand: "Nikon",
    model: "FG-20",
    category: "Cameras & Photo > Film Cameras",
    description:
      "Classic 35mm film camera paired with a fast 50mm prime lens in good used condition. Review all photos for cosmetic details.",
    conditionSummary:
      "Good condition with light cosmetic wear; controls and lens rings move smoothly.",
    defects: ["Minor base scuff"],
    positives: ["Clean lens glass"],
    attributes: { Brand: "Nikon", Model: "FG-20", Type: "35mm film camera" },
    keywords: ["nikon fg-20", "35mm film camera", "slr camera", "film camera"],
    weightOz: 34,
    dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
    fragile: true,
    compPricesCents: [15000, 17000, 18500, 18700, 20000, 22000],
  },
  headphones: {
    title: "Sony WH-1000XM4 Wireless Noise-Canceling Headphones",
    brand: "Sony",
    model: "WH-1000XM4",
    category: "Consumer Electronics > Headphones",
    description:
      "Over-ear wireless noise-canceling headphones with a comfortable fit and protective travel case in good used condition.",
    conditionSummary: "Light signs of use; ear cups and headband are intact.",
    defects: ["Light headband wear"],
    positives: ["Includes travel case"],
    attributes: { Brand: "Sony", Model: "WH-1000XM4", Type: "Wireless headphones" },
    keywords: ["sony wh-1000xm4", "wireless headphones", "noise canceling"],
    weightOz: 22,
    dimensions: { lengthIn: 9, widthIn: 8, heightIn: 4 },
    fragile: false,
    compPricesCents: [12000, 13500, 15000, 16000, 17500, 19000],
  },
  lamp: {
    title: "Mid-Century Ceramic Table Lamp with Linen Shade",
    brand: "Unbranded",
    model: "Unknown",
    category: "Home & Garden > Home Décor > Lamps",
    description:
      "Sculptural mid-century style table lamp with a rounded ceramic base and a warm linen drum shade in good used condition.",
    conditionSummary: "Glaze has subtle hand-finished variation; lamp powers on.",
    defects: ["Faint age toning on shade"],
    positives: ["Working lamp"],
    attributes: { Brand: "Unbranded", Type: "Table lamp", Style: "Mid-century modern" },
    keywords: ["table lamp", "mid-century lamp", "ceramic lamp", "linen shade"],
    weightOz: 72,
    dimensions: { lengthIn: 14, widthIn: 14, heightIn: 20 },
    fragile: true,
    compPricesCents: [5500, 6500, 7200, 8000, 9000, 9800],
  },
};

function daysBefore(date: Date, days: number): Date {
  return new Date(date.getTime() - days * 24 * 60 * 60 * 1000);
}

function buildFixtureResearch(
  profile: FixtureProfile,
  generatedAt: Date,
): MarketResearch {
  const comps: MarketComp[] = profile.compPricesCents.map((priceCents, index) => ({
    id: `comp-${profile.model.toLowerCase()}-${index + 1}`,
    title: `${profile.title} comp ${index + 1}`,
    priceCents,
    currency: "USD",
    condition: "Good",
    kind: "active",
    date: null,
    platform: "eBay",
    url: null,
    matchScore: Math.max(0.5, 0.95 - index * 0.05),
  }));
  return {
    source: "ebay_browse",
    compType: "active",
    query: profile.title,
    currency: "USD",
    generatedAt: generatedAt.toISOString(),
    stats: computeResearchStats(comps),
    comps,
    disclaimer: "Live eBay active-listing test fixture.",
  };
}

function buildFixtureListing(item: InventoryItem, created: Date): ListingDraft {
  const priceCents = item.listingPriceCents ?? item.pricing?.recommendedCents ?? 1999;
  const conditionDescription =
    `${item.conditionSummary}. Flaws: ${item.defects.join("; ") || "none noted"}.`.slice(
      0,
      1000,
    );
  return {
    source: "opencode",
    generatedAt: created.toISOString(),
    updatedAt: created.toISOString(),
    title: truncateTitle(item.title),
    description: `${item.description}\n\nCONDITION\n${item.conditionSummary}\n\nDETAILS\nBrand: ${item.brand}\n\nSHIPPING\nShips with tracking.\n\nRETURNS\n30-day returns accepted.`,
    categoryPath: item.category,
    categoryId: "",
    conditionGrade: item.conditionGrade,
    conditionDescription,
    priceCents,
    currency: "USD",
    quantity: normalizeListingQuantity(item.quantity),
    itemSpecifics: [
      { name: "Brand", value: item.brand || "Unbranded" },
      { name: "Model", value: item.model || "Unknown" },
      { name: "Condition", value: "Good" },
    ],
    keywords: normalizeListingKeywords(item.tags, 13),
    shippingStrategy: item.shipping?.freeShippingSuggested
      ? "free_shipping"
      : "buyer_pays",
    shippingCostCents: item.shipping?.recommendedCostCents ?? 0,
    returns:
      "30-day returns accepted. Buyer pays return shipping unless the item arrives not as described.",
    package: defaultListingPackage(toListingGenerationInput(item)),
    status: "ready",
    disclaimer: "Test fixture listing generated from local live stubs.",
  };
}

/** Builds a deterministic complete live-style item fixture for AI, adapter, and route tests. */
export function buildSampleItem(
  seed: SampleSeed,
  userId: string,
  now: Date,
): InventoryItem {
  const created = daysBefore(now, seed.daysAgo);
  const profile = PROFILES[seed.key];
  const analysis: AiAnalysis = {
    source: "opencode",
    generatedAt: created.toISOString(),
    profileId: "live-fixture",
    identification: {
      title: profile.title,
      brand: profile.brand,
      model: profile.model,
      category: profile.category,
      confidence: 0.93,
      description: profile.description,
    },
    condition: {
      grade: "good",
      score: 7,
      confidence: 0.82,
      summary: profile.conditionSummary,
      defects: [...profile.defects],
      positives: [...profile.positives],
      recommendations: ["Review all photos before listing."],
    },
    attributes: { ...profile.attributes },
    keywords: [...profile.keywords],
    photoNotes: ["Local live-stub test fixture."],
    disclaimer: "Test fixture analysis.",
  };
  const base: InventoryItem = {
    id: seed.id,
    userId,
    sku: generateSku(seed.id),
    title: analysis.identification.title,
    category: analysis.identification.category,
    brand: analysis.identification.brand,
    model: analysis.identification.model,
    description: analysis.identification.description,
    status: seed.status,
    conditionGrade: analysis.condition.grade,
    conditionScore: analysis.condition.score,
    conditionSummary: analysis.condition.summary,
    conditionNotes: "",
    defects: [...analysis.condition.defects],
    costBasisCents: seed.costBasisCents,
    targetPriceCents: null,
    listingPriceCents: null,
    currency: "USD",
    quantity: 1,
    tags: analysis.keywords.slice(0, 8),
    location: "Shelf A",
    acquisitionSource: "Sample inventory",
    acquisitionDate: null,
    weightOz: profile.weightOz,
    dimensions: { ...profile.dimensions },
    fragile: profile.fragile,
    aiAnalysis: analysis,
    research: null,
    pricing: null,
    shipping: null,
    listing: null,
    publication: null,
    captureFlow: "photo_only",
    conditionPreference: "auto",
    stockPhotosEnabled: false,
    autoEnhance: true,
    captureHint: seed.hint,
    processingStage: null,
    processingError: null,
    processingWarnings: [],
    publicToken: seed.id,
    createdAt: created.toISOString(),
    updatedAt: daysBefore(now, Math.max(0, seed.daysAgo - 0.5)).toISOString(),
  };

  const research = buildFixtureResearch(profile, created);
  let item = attachResearchAndPricing(base, research, created);
  item = attachShipping(item, created);

  if (!seed.skipListing) {
    const listing = buildFixtureListing(item, created);
    item = {
      ...item,
      listing,
      listingPriceCents: listing.priceCents,
      targetPriceCents: item.targetPriceCents ?? listing.priceCents,
    };
  }

  return item;
}
