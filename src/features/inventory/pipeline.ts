import type {
  AiAnalysis,
  AiAnalysisProvider,
  AnalysisImageInput,
} from "@/features/analysis/types";
import { conditionGradeMeta } from "@/features/condition/types";
import { detectDemoProfile } from "@/features/demo/demo-catalog";
import type { ListingGenerationProvider } from "@/features/listings/types";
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
  now?: () => Date;
  onProgress?: (stage: PipelineStage) => void;
};

export type AnalysisPipelineInput = {
  item: InventoryItem;
  hint: string;
  photoCount: number;
  /** Resolved image data URLs for server-side/demo calls; remote live analysis loads photos by id. */
  images?: AnalysisImageInput[];
  /** Persisted photo ids to analyze, in display order (max 4). */
  photoIds?: string[];
  /** Regenerate the listing draft (default true on first capture). */
  regenerateListing?: boolean;
  /** Keep existing target/listing price on re-analysis (default false). */
  preservePrice?: boolean;
};

export type AnalysisPipelineResult = {
  item: InventoryItem;
  warnings: string[];
};

const LOCKED_STATUSES = new Set(["demo_listed", "listed", "sold", "archived"]);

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
  const profile = detectDemoProfile(analysis.identification.title);
  // Only the clearly labeled demo analysis path may seed demo shipping measurements.
  const useDemoShippingSeed = analysis.demo;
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
    weightOz: useDemoShippingSeed ? profile.shipping.weightOz : item.weightOz,
    dimensions: useDemoShippingSeed
      ? {
          lengthIn: profile.shipping.lengthIn,
          widthIn: profile.shipping.widthIn,
          heightIn: profile.shipping.heightIn,
        }
      : item.dimensions,
    fragile: useDemoShippingSeed ? profile.shipping.fragile : item.fragile,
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
  // Missing live measurements stay an explicit missing state (no shipping estimate),
  // never synthetic demo-catalog package defaults.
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
  const restoreStatus = baseItem.status === "analyzing" ? "draft" : baseItem.status;
  const locked = LOCKED_STATUSES.has(baseItem.status);

  deps.onProgress?.("analyzing");
  await inventory.update(baseItem.userId, baseItem.id, { status: "analyzing" });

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
    status: locked ? item.status : "ready",
  });

  deps.onProgress?.("researching");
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
    deps.onProgress?.("pricing");
    item = attachResearchAndPricing(item, researchResult, clock(), preservePrice);
  }

  deps.onProgress?.("shipping");
  const missingShippingMeasurements = !hasShippingMeasurements({
    weightOz: item.weightOz,
    dimensions: item.dimensions,
  });
  item = attachShipping(item, clock());
  if (missingShippingMeasurements) {
    warnings.push(`Shipping estimate skipped: ${MISSING_SHIPPING_MEASUREMENTS_MESSAGE}`);
  }

  deps.onProgress?.("drafting");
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

  deps.onProgress?.("finalizing");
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
