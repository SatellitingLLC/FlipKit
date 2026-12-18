import { buildDemoAnalysis } from "@/features/analysis/demo-provider";
import type { EnhancedPhoto } from "@/features/capture/capture-service";
import { detectDemoProfile } from "@/features/demo/demo-catalog";
import { attachResearchAndPricing, attachShipping } from "@/features/inventory/pipeline";
import type { InventoryItem, InventoryRepository } from "@/features/inventory/types";
import { buildDemoListing } from "@/features/listings/generation";
import { demoPublicationFromListing } from "@/features/marketplace/demo-adapter";
import type { PhotoRepository } from "@/features/photos/types";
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

const SAMPLE_SEEDS: SampleSeed[] = [
  {
    key: "headphones",
    id: SAMPLE_ITEM_IDS.headphones,
    slug: "headphones",
    hint: "Sony WH-1000XM4 wireless noise-canceling headphones",
    costBasisCents: 8000,
    status: "demo_listed",
    demoListed: true,
    daysAgo: 0,
  },
  {
    key: "camera",
    id: SAMPLE_ITEM_IDS.camera,
    slug: "camera",
    hint: "Nikon FG-20 35mm film camera with 50mm lens",
    costBasisCents: 6500,
    status: "ready",
    daysAgo: 1,
  },
  {
    key: "lamp",
    id: SAMPLE_ITEM_IDS.lamp,
    slug: "lamp",
    hint: "Mid-century ceramic table lamp with linen shade",
    costBasisCents: 3200,
    status: "draft",
    skipListing: true,
    daysAgo: 3,
  },
];

export type SampleInventoryDeps = {
  inventory: InventoryRepository;
  photos: PhotoRepository;
  userId: string;
  enhancePhoto?: (blob: Blob, fileName: string) => Promise<EnhancedPhoto>;
  fetchImpl?: typeof fetch;
  now?: Date;
};

export type SampleLoadResult = {
  created: number;
  skipped: number;
  warnings: string[];
};

function daysBefore(date: Date, days: number): Date {
  return new Date(date.getTime() - days * 24 * 60 * 60 * 1000);
}

/**
 * Builds a complete deterministic sample item (analysis, demo comps, pricing, shipping,
 * listing) so the local workspace can be explored without external services.
 */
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

/**
 * Seeds the local workspace with three curated demo items and their photos.
 * Existing sample items are skipped, so it is safe to call more than once.
 */
export async function loadSampleInventory(
  deps: SampleInventoryDeps,
): Promise<SampleLoadResult> {
  const now = deps.now ?? new Date();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const warnings: string[] = [];
  let created = 0;
  let skipped = 0;

  for (const seed of SAMPLE_SEEDS) {
    const existing = await deps.inventory.get(deps.userId, seed.id);
    if (existing) {
      skipped += 1;
      continue;
    }
    const item = buildSampleItem(seed, deps.userId, now);

    // Load the bundled sample photo (if available) before creating the item so counters are accurate.
    let originalBlob: Blob | null = null;
    try {
      const response = await fetchImpl(`/samples/${seed.slug}.jpg`, {
        cache: "force-cache",
      });
      if (response.ok) originalBlob = await response.blob();
    } catch {
      warnings.push(`Sample photo for ${seed.slug} could not be loaded.`);
    }

    await deps.inventory.create({ ...item, id: item.id });
    created += 1;

    if (originalBlob) {
      const fileName = `${seed.slug}.jpg`;
      try {
        const original = await deps.photos.save(
          deps.userId,
          {
            itemId: item.id,
            parentId: null,
            role: "original",
            fileName,
            mimeType: "image/jpeg",
            width: 1200,
            height: 1200,
            sizeBytes: originalBlob.size,
            sortOrder: 0,
            storagePath: null,
          },
          originalBlob,
        );
        if (deps.enhancePhoto) {
          try {
            const enhanced = await deps.enhancePhoto(originalBlob, fileName);
            await deps.photos.save(
              deps.userId,
              {
                itemId: item.id,
                parentId: original.id,
                role: "enhanced",
                fileName: `${seed.slug}-enhanced.jpg`,
                mimeType: enhanced.mimeType,
                width: enhanced.width,
                height: enhanced.height,
                sizeBytes: enhanced.blob.size,
                sortOrder: 0,
                storagePath: null,
              },
              enhanced.blob,
            );
          } catch {
            warnings.push(`Sample photo for ${seed.slug} was kept unenhanced.`);
          }
        }
      } catch {
        warnings.push(`Sample photo for ${seed.slug} could not be saved.`);
      }
    }
  }

  return { created, skipped, warnings };
}
