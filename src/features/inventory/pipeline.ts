import type {
  AiAnalysis,
  AiAnalysisProvider,
  AnalysisImageInput,
} from "@/features/analysis/types";
import {
  applyCaptureConditionPreference,
  resolvedConditionPreference,
  stockPhotoAllowance,
  type CaptureFlow,
  type ConditionPreference,
} from "@/features/capture/capture-flow";
import type { StockPhotoProvider } from "@/features/capture/stock-photos";
import { conditionGradeMeta } from "@/features/condition/types";
import type { ListingGenerationProvider } from "@/features/listings/types";
import type { PhotoRecord, PhotoRepository } from "@/features/photos/types";
import { calculatePricing } from "@/features/research/pricing";
import type { MarketResearchProvider } from "@/features/research/types";
import {
  MISSING_SHIPPING_MEASUREMENTS_MESSAGE,
  hasShippingMeasurements,
  recommendShipping,
} from "@/features/shipping/service";
import type { InventoryItem, InventoryRepository } from "./types";

export const MAX_INVENTORY_TITLE_LENGTH = 200;

export type PipelineStage =
  "analyzing" | "researching" | "pricing" | "shipping" | "drafting" | "finalizing";

export type AnalysisPipelineDeps = {
  inventory: InventoryRepository;
  ai: AiAnalysisProvider;
  research: MarketResearchProvider;
  listing: ListingGenerationProvider;
  photos?: PhotoRepository;
  stockPhotos?: StockPhotoProvider;
  now?: () => Date;
  onProgress?: (stage: PipelineStage) => void | Promise<void>;
};

export type AnalysisPipelineInput = {
  item: InventoryItem;
  hint: string;
  photoCount: number;
  /** Resolved image data URLs for server-side providers; remote analysis loads photos by id. */
  images?: AnalysisImageInput[];
  /** Persisted photo ids to analyze, in display order (max 4). */
  photoIds?: string[];
  /** Regenerate the listing draft (default true on first capture). */
  regenerateListing?: boolean;
  /** Keep existing target/listing price on re-analysis (default false). */
  preservePrice?: boolean;
  captureFlow?: CaptureFlow;
  conditionPreference?: ConditionPreference;
  stockPhotosEnabled?: boolean;
};

export type AnalysisPipelineResult = {
  item: InventoryItem;
  warnings: string[];
};

const LOCKED_STATUSES = new Set(["listed", "sold", "archived"]);

function clampInventoryTitle(value: string, fallback: string): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  const sliced = trimmed.slice(0, MAX_INVENTORY_TITLE_LENGTH).trim();
  return sliced || fallback;
}

export function applyAnalysisToItem(
  item: InventoryItem,
  analysis: AiAnalysis,
): InventoryItem {
  return {
    ...item,
    title: clampInventoryTitle(analysis.identification.title, item.title),
    brand: analysis.identification.brand,
    model: analysis.identification.model,
    category: analysis.identification.category,
    description: analysis.identification.description,
    conditionGrade: analysis.condition.grade,
    conditionScore: analysis.condition.score,
    conditionSummary: analysis.condition.summary,
    conditionNotes: "",
    defects: [...analysis.condition.defects],
    tags: analysis.keywords.slice(0, 8),
    // Analysis never invents physical measurements or fragility; preserve seller-entered values.
    weightOz: item.weightOz,
    dimensions: item.dimensions,
    fragile: item.fragile,
    aiAnalysis: analysis,
  };
}

export function attachResearchAndPricing(
  item: InventoryItem,
  research: NonNullable<InventoryItem["research"]>,
  now: Date,
  preservePrice = false,
): InventoryItem {
  const pricing = calculatePricing({
    research,
    conditionGrade: item.conditionGrade,
    costBasisCents: item.costBasisCents,
    now,
  });
  const listingPriceCents = preservePrice
    ? (item.listingPriceCents ?? pricing.recommendedCents)
    : pricing.recommendedCents;
  const targetPriceCents = preservePrice
    ? (item.targetPriceCents ?? pricing.recommendedCents)
    : pricing.recommendedCents;
  return { ...item, research, pricing, listingPriceCents, targetPriceCents };
}

export function attachShipping(item: InventoryItem, now: Date): InventoryItem {
  // Missing measurements stay an explicit missing state (no shipping estimate),
  // never synthetic package defaults.
  if (
    !hasShippingMeasurements({ weightOz: item.weightOz, dimensions: item.dimensions })
  ) {
    return { ...item, shipping: null };
  }
  const shipping = recommendShipping(
    {
      title: item.title,
      category: item.category,
      conditionGrade: item.conditionGrade,
      listingPriceCents: item.listingPriceCents,
      weightOz: item.weightOz,
      dimensions: item.dimensions,
      fragile: item.fragile,
    },
    now,
  );
  return { ...item, shipping };
}

/**
 * Orchestrates the AI-assisted pipeline for an already-persisted item:
 * analysis → research → pricing → shipping → listing draft.
 * Business logic lives here (not in React components) so it can be tested and reused.
 */
export async function runItemAnalysisPipeline(
  deps: AnalysisPipelineDeps,
  input: AnalysisPipelineInput,
): Promise<AnalysisPipelineResult> {
  const { inventory, ai, research, listing } = deps;
  const clock = deps.now ?? (() => new Date());
  const warnings: string[] = [];
  const { item: baseItem, hint, photoCount, photoIds } = input;
  const images = input.images ?? [];
  const regenerateListing = input.regenerateListing ?? true;
  const preservePrice = input.preservePrice ?? false;
  const captureFlow = input.captureFlow;
  const conditionPreference = input.conditionPreference ?? "auto";
  const forcedNewCondition = captureFlow
    ? resolvedConditionPreference(captureFlow, conditionPreference) === "new"
    : false;
  const pendingCapture = baseItem.status === "analyzing";
  const restoreStatus = pendingCapture ? "draft" : baseItem.status;
  const locked = LOCKED_STATUSES.has(baseItem.status);

  await deps.onProgress?.("analyzing");
  if (pendingCapture) {
    // Pending async captures were created as "analyzing" and stay locked while the
    // worker runs. Re-analysis of an existing item keeps its current status so a
    // closed tab cannot leave it locked in "analyzing".
    await inventory.update(baseItem.userId, baseItem.id, { status: "analyzing" });
  }

  let analysis: AiAnalysis;
  try {
    analysis = await ai.analyze({
      hint,
      photoCount,
      images,
      itemId: baseItem.id,
      photoIds,
    });
  } catch (error) {
    await inventory.update(baseItem.userId, baseItem.id, { status: restoreStatus });
    throw error;
  }

  if (captureFlow) {
    analysis = applyCaptureConditionPreference(
      analysis,
      captureFlow,
      conditionPreference,
      { stockPhotosEnabled: input.stockPhotosEnabled },
    );
  }

  let item = applyAnalysisToItem(baseItem, analysis);
  item = await inventory.update(item.userId, item.id, {
    title: item.title,
    brand: item.brand,
    model: item.model,
    category: item.category,
    description: item.description,
    conditionGrade: item.conditionGrade,
    conditionScore: item.conditionScore,
    conditionSummary: item.conditionSummary,
    conditionNotes: item.conditionNotes,
    defects: item.defects,
    tags: item.tags,
    weightOz: item.weightOz,
    dimensions: item.dimensions,
    fragile: item.fragile,
    aiAnalysis: analysis,
    // Keep async captures locked as "analyzing" until research/listing finish.
    status: pendingCapture ? "analyzing" : locked ? item.status : "ready",
  });

  if (captureFlow === "stock_photos" && input.stockPhotosEnabled) {
    if (!deps.photos || !deps.stockPhotos) {
      warnings.push(
        "Stock photos are unavailable for this capture. Seller photos were kept.",
      );
    } else {
      const photosRepo = deps.photos;
      const stockPhotoProvider = deps.stockPhotos;
      try {
        const existingPhotos = await photosRepo.listByItem(item.userId, item.id);
        const userOriginals = existingPhotos
          .filter((photo) => photo.role === "original")
          .sort(
            (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
          );
        const limit = stockPhotoAllowance(userOriginals.length);
        if (limit > 0) {
          let candidates: Awaited<ReturnType<StockPhotoProvider["fetchStockPhotos"]>> =
            [];
          try {
            candidates = await stockPhotoProvider.fetchStockPhotos({
              query: item.title,
              limit,
            });
          } catch (error) {
            warnings.push(
              `Stock photos could not be fetched: ${error instanceof Error ? error.message : "unknown provider error"}`,
            );
          }

          const savedStock: PhotoRecord[] = [];
          for (const candidate of candidates) {
            if (savedStock.length >= limit) break;
            try {
              const saved = await photosRepo.save(
                item.userId,
                {
                  itemId: item.id,
                  parentId: null,
                  role: "stock",
                  fileName: candidate.fileName,
                  sortOrder: savedStock.length,
                  storagePath: null,
                },
                candidate.blob,
              );
              savedStock.push(saved);
            } catch (error) {
              warnings.push(
                `Stock photo "${candidate.fileName}" could not be saved: ${error instanceof Error ? error.message : "unknown error"}`,
              );
            }
          }

          if (savedStock.length > 0) {
            const enhancedByParent = new Map<string, PhotoRecord>();
            for (const photo of existingPhotos) {
              if (photo.role === "enhanced" && photo.parentId) {
                enhancedByParent.set(photo.parentId, photo);
              }
            }
            for (let index = 0; index < userOriginals.length; index += 1) {
              const original = userOriginals[index]!;
              const sortOrder = savedStock.length + index;
              try {
                if (original.sortOrder !== sortOrder) {
                  await photosRepo.updateSortOrder(item.userId, original.id, sortOrder);
                }
                const enhanced = enhancedByParent.get(original.id);
                if (enhanced && enhanced.sortOrder !== sortOrder) {
                  await photosRepo.updateSortOrder(item.userId, enhanced.id, sortOrder);
                }
              } catch (error) {
                warnings.push(
                  `Seller photos could not be reordered after stock photos: ${error instanceof Error ? error.message : "unknown error"}`,
                );
              }
            }
          }
        }
      } catch (error) {
        warnings.push(
          `Stock photos could not be loaded: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    }
  }

  await deps.onProgress?.("researching");
  let researchResult = baseItem.research;
  try {
    researchResult = await research.research({
      query: item.title,
      category: item.category,
      conditionGrade: item.conditionGrade,
      hint,
    });
  } catch (error) {
    warnings.push(
      `Market research is unavailable: ${error instanceof Error ? error.message : "unknown provider error"}`,
    );
  }

  if (researchResult) {
    await deps.onProgress?.("pricing");
    item = attachResearchAndPricing(item, researchResult, clock(), preservePrice);
  }

  await deps.onProgress?.("shipping");
  const missingShippingMeasurements = !hasShippingMeasurements({
    weightOz: item.weightOz,
    dimensions: item.dimensions,
  });
  item = attachShipping(item, clock());
  if (missingShippingMeasurements) {
    warnings.push(`Shipping estimate skipped: ${MISSING_SHIPPING_MEASUREMENTS_MESSAGE}`);
  }

  await deps.onProgress?.("drafting");
  if (regenerateListing) {
    try {
      const draft = await listing.generate(item);
      item = { ...item, listing: draft };
    } catch (error) {
      warnings.push(
        `Listing draft could not be generated: ${error instanceof Error ? error.message : "unknown provider error"}`,
      );
    }
  }

  if (forcedNewCondition && item.listing) {
    item = {
      ...item,
      listing: {
        ...item.listing,
        conditionGrade: "new",
        conditionDescription:
          captureFlow === "stock_photos"
            ? "New in box condition."
            : "New condition as selected during capture.",
      },
    };
  }

  await deps.onProgress?.("finalizing");
  item = await inventory.update(item.userId, item.id, {
    aiAnalysis: item.aiAnalysis,
    research: item.research,
    pricing: item.pricing,
    shipping: item.shipping,
    targetPriceCents: item.targetPriceCents,
    listingPriceCents: item.listingPriceCents,
    listing: item.listing,
    status: locked ? item.status : "ready",
    conditionGrade: item.conditionGrade,
    processingStage: null,
    processingError: null,
    processingWarnings: [],
  });

  return { item, warnings };
}

export function describePipelineStage(stage: PipelineStage): string {
  const map: Record<PipelineStage, string> = {
    analyzing: "Identifying the item and assessing condition",
    researching: "Gathering comparable listings",
    pricing: "Calculating a pricing recommendation",
    shipping: "Planning packaging and shipping",
    drafting: "Writing your listing draft",
    finalizing: "Saving everything to your workspace",
  };
  return map[stage];
}

export function pipelineStageProgress(stage: PipelineStage): number {
  const order: PipelineStage[] = [
    "analyzing",
    "researching",
    "pricing",
    "shipping",
    "drafting",
    "finalizing",
  ];
  return Math.round(((order.indexOf(stage) + 1) / (order.length + 1)) * 100);
}

export function fallbackConditionScore(grade: InventoryItem["conditionGrade"]): number {
  return conditionGradeMeta[grade].defaultScore;
}
