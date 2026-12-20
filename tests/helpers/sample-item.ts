import { buildDemoAnalysis } from "@/features/analysis/demo-provider";
import { detectDemoProfile } from "@/features/demo/demo-catalog";
import { attachResearchAndPricing, attachShipping } from "@/features/inventory/pipeline";
import type { InventoryItem } from "@/features/inventory/types";
import { buildDemoListing } from "@/features/listings/generation";
import { demoPublicationFromListing } from "@/features/marketplace/demo-adapter";
import { buildDemoResearch } from "@/features/research/demo-provider";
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
  demoListed?: boolean;
  daysAgo: number;
};

function daysBefore(date: Date, days: number): Date {
  return new Date(date.getTime() - days * 24 * 60 * 60 * 1000);
}

/** Builds a deterministic complete item fixture for AI, adapter, and route tests. */
export function buildSampleItem(
  seed: SampleSeed,
  userId: string,
  now: Date,
): InventoryItem {
  const created = daysBefore(now, seed.daysAgo);
  const analysis = buildDemoAnalysis(
    { hint: seed.hint, photoCount: 1, images: [] },
    created,
  );
  const profile = detectDemoProfile(seed.hint);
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
    weightOz: profile.shipping.weightOz,
    dimensions: {
      lengthIn: profile.shipping.lengthIn,
      widthIn: profile.shipping.widthIn,
      heightIn: profile.shipping.heightIn,
    },
    fragile: profile.shipping.fragile,
    aiAnalysis: analysis,
    research: null,
    pricing: null,
    shipping: null,
    listing: null,
    publication: null,
    createdAt: created.toISOString(),
    updatedAt: daysBefore(now, Math.max(0, seed.daysAgo - 0.5)).toISOString(),
  };

  const research = buildDemoResearch(
    {
      query: base.title,
      category: base.category,
      conditionGrade: base.conditionGrade,
      hint: seed.hint,
    },
    created,
  );
  let item = attachResearchAndPricing(base, research, created);
  item = attachShipping(item, created);

  if (!seed.skipListing) {
    const listing = buildDemoListing(item, created);
    item = {
      ...item,
      listing,
      listingPriceCents: listing.priceCents,
      targetPriceCents: item.targetPriceCents ?? listing.priceCents,
      publication: seed.demoListed
        ? demoPublicationFromListing(item.sku, listing, daysBefore(now, 0.25))
        : null,
    };
  }

  return item;
}
