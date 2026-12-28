import "server-only";
import type { AiAnalysisProvider } from "@/features/analysis/types";
import { MAX_CAPTURE_PHOTOS } from "@/features/capture/capture-flow";
import type { StockPhotoProvider } from "@/features/capture/stock-photos";
import type {
  InventoryItem,
  InventoryRepository,
  InventoryUpdate,
} from "@/features/inventory/types";
import {
  runItemAnalysisPipeline,
  type PipelineStage,
} from "@/features/inventory/pipeline";
import type { ListingGenerationProvider } from "@/features/listings/types";
import type { PhotoRepository } from "@/features/photos/types";
import type { MarketResearchProvider } from "@/features/research/types";
import { errorMessage } from "@/lib/errors";
import { loadAnalysisImages } from "@/server/ai/analyze-images";
import { enhanceImage } from "@/server/images/enhance";

export type ProcessCaptureEnhanceResult = {
  data: Buffer;
  width: number;
  height: number;
  sizeBytes: number;
  inputFormat: string | null;
};

export type ProcessCaptureRateLimitKind =
  "analysis" | "research" | "listing" | "imageEnhance";

export type ProcessCaptureDeps = {
  inventory: InventoryRepository;
  photos: PhotoRepository;
  ai: AiAnalysisProvider;
  research: MarketResearchProvider;
  listing: ListingGenerationProvider;
  stockPhotos?: StockPhotoProvider;
  enhancePhoto?: (blob: Blob, mimeType: string) => Promise<ProcessCaptureEnhanceResult>;
  enforceRateLimit?: (kind: ProcessCaptureRateLimitKind) => Promise<void>;
  now?: () => Date;
  onProgress?: (stage: PipelineStage) => void;
};

export type ProcessPendingCaptureInput = {
  userId: string;
  itemId: string;
};

export type ProcessPendingCaptureResult = {
  processed: boolean;
  item?: InventoryItem;
  warnings: string[];
};

const MAX_PROCESSING_ERROR_LENGTH = 1000;
const MAX_PROCESSING_WARNINGS = 20;
const MAX_PROCESSING_WARNING_LENGTH = 1000;

function enhancedFileName(fileName: string): string {
  const stem = fileName.replace(/\.[a-z0-9]+$/i, "");
  return `${stem || "photo"}-enhanced.jpg`;
}

function normalizeWarnings(warnings: readonly string[]): string[] {
  return warnings
    .slice(0, MAX_PROCESSING_WARNINGS)
    .map((warning) => warning.slice(0, MAX_PROCESSING_WARNING_LENGTH));
}

async function defaultEnhancePhoto(
  blob: Blob,
  mimeType: string,
): Promise<ProcessCaptureEnhanceResult> {
  const buffer = Buffer.from(await blob.arrayBuffer());
  return enhanceImage(buffer, mimeType);
}

function withAnalysisRateLimit(
  provider: AiAnalysisProvider,
  enforce: ProcessCaptureDeps["enforceRateLimit"],
): AiAnalysisProvider {
  if (!enforce) return provider;
  return {
    id: provider.id,
    label: provider.label,
    analyze: async (input) => {
      await enforce("analysis");
      return provider.analyze(input);
    },
  };
}

function withResearchRateLimit(
  provider: MarketResearchProvider,
  enforce: ProcessCaptureDeps["enforceRateLimit"],
): MarketResearchProvider {
  if (!enforce) return provider;
  return {
    id: provider.id,
    label: provider.label,
    research: async (input) => {
      await enforce("research");
      return provider.research(input);
    },
  };
}

function withListingRateLimit(
  provider: ListingGenerationProvider,
  enforce: ProcessCaptureDeps["enforceRateLimit"],
): ListingGenerationProvider {
  if (!enforce) return provider;
  return {
    id: provider.id,
    label: provider.label,
    generate: async (input) => {
      await enforce("listing");
      return provider.generate(input);
    },
  };
}

function withStockPhotosRateLimit(
  provider: StockPhotoProvider,
  enforce: ProcessCaptureDeps["enforceRateLimit"],
): StockPhotoProvider {
  if (!enforce) return provider;
  return {
    id: provider.id,
    label: provider.label,
    fetchStockPhotos: async (input) => {
      await enforce("research");
      return provider.fetchStockPhotos(input);
    },
  };
}

/**
 * Runs the deferred capture pipeline for a queued item: atomic claim, server-side
 * photo enhancement, AI analysis with server-loaded image data URLs, condition
 * rules, stock photos, research, pricing, shipping, and listing generation.
 * Never throws on pipeline failure; persists a safe error on the item and returns
 * it to a draft state instead.
 */
export async function processPendingCapture(
  deps: ProcessCaptureDeps,
  input: ProcessPendingCaptureInput,
): Promise<ProcessPendingCaptureResult> {
  const { userId, itemId } = input;
  let item: InventoryItem | null;
  try {
    item = await deps.inventory.get(userId, itemId);
  } catch {
    return { processed: false, warnings: [] };
  }
  if (!item || item.status !== "analyzing") {
    return { processed: false, warnings: [] };
  }
  if (item.processingStage !== "queued" && item.processingStage !== "starting") {
    return { processed: false, warnings: [] };
  }

  const nextStage = item.autoEnhance ? "enhancing" : "analyzing";
  let claimed: InventoryItem | null;
  try {
    claimed = await deps.inventory.claimCaptureProcessing(userId, itemId, {
      stages: ["queued", "starting"],
      nextStage,
    });
  } catch {
    return { processed: false, warnings: [] };
  }
  if (!claimed) {
    return { processed: false, warnings: [] };
  }

  const warnings: string[] = [];
  const initialState = claimed;
  try {
    await deps.inventory.update(userId, itemId, { processingError: null });

    const existingPhotos = await deps.photos.listByItem(userId, itemId);
    const userOriginals = existingPhotos
      .filter((photo) => photo.role === "original")
      .sort(
        (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
      );

    if (userOriginals.length === 0) {
      throw new Error(
        "This capture has no seller photos. Add at least one photo before analyzing the item.",
      );
    }
    if (userOriginals.length > MAX_CAPTURE_PHOTOS) {
      throw new Error(`You can attach up to ${MAX_CAPTURE_PHOTOS} photos per item.`);
    }

    if (initialState.autoEnhance) {
      const enhancePhoto = deps.enhancePhoto ?? defaultEnhancePhoto;
      let enhancementBlockedReason: string | null = null;
      for (const original of userOriginals) {
        if (enhancementBlockedReason !== null) {
          warnings.push(
            `Photo "${original.fileName}" could not be enhanced: ${enhancementBlockedReason}. The original was kept.`,
          );
          continue;
        }
        try {
          await deps.enforceRateLimit?.("imageEnhance");
        } catch (error) {
          enhancementBlockedReason = errorMessage(
            error,
            "Photo enhancement is unavailable right now",
          );
          warnings.push(
            `Photo "${original.fileName}" could not be enhanced: ${enhancementBlockedReason}. The original was kept.`,
          );
          continue;
        }
        try {
          const blob = await deps.photos.getBlob(original);
          if (!blob) {
            warnings.push(
              `Photo "${original.fileName}" could not be loaded for enhancement. The original was kept.`,
            );
            continue;
          }
          const enhanced = await enhancePhoto(blob, blob.type || "image/jpeg");
          await deps.photos.save(
            userId,
            {
              itemId,
              parentId: original.id,
              role: "enhanced",
              fileName: enhancedFileName(original.fileName),
              sortOrder: original.sortOrder,
              storagePath: null,
            },
            new Blob([new Uint8Array(enhanced.data)], { type: "image/jpeg" }),
          );
        } catch (error) {
          warnings.push(
            `Photo "${original.fileName}" could not be enhanced: ${error instanceof Error ? error.message : "unknown error"}. The original was kept.`,
          );
        }
      }
    }

    const refreshed = (await deps.inventory.get(userId, itemId)) ?? initialState;
    const photoIds = userOriginals.slice(0, 4).map((photo) => photo.id);
    const images = await loadAnalysisImages(deps.photos, userId, itemId, photoIds);
    const hint =
      refreshed.captureHint ||
      (refreshed.title !== "Untitled item" ? refreshed.title : "");

    const result = await runItemAnalysisPipeline(
      {
        inventory: deps.inventory,
        ai: withAnalysisRateLimit(deps.ai, deps.enforceRateLimit),
        research: withResearchRateLimit(deps.research, deps.enforceRateLimit),
        listing: withListingRateLimit(deps.listing, deps.enforceRateLimit),
        photos: deps.photos,
        stockPhotos: deps.stockPhotos
          ? withStockPhotosRateLimit(deps.stockPhotos, deps.enforceRateLimit)
          : undefined,
        now: deps.now,
        onProgress: async (stage) => {
          await deps.inventory.update(userId, itemId, {
            processingStage: stage,
            processingError: null,
          });
          deps.onProgress?.(stage);
        },
      },
      {
        item: refreshed,
        hint,
        photoCount: userOriginals.length,
        photoIds,
        images,
        regenerateListing: true,
        preservePrice: false,
        captureFlow: refreshed.captureFlow,
        conditionPreference: refreshed.conditionPreference,
        stockPhotosEnabled: refreshed.stockPhotosEnabled,
      },
    );
    warnings.push(...result.warnings);

    const finalItem = await deps.inventory.update(userId, itemId, {
      processingWarnings: normalizeWarnings(warnings),
      processingStage: null,
      processingError: null,
    });
    return { processed: true, item: finalItem, warnings };
  } catch (error) {
    const message = errorMessage(error, "Capture processing failed.").slice(
      0,
      MAX_PROCESSING_ERROR_LENGTH,
    );
    const safeWarnings = normalizeWarnings(warnings);
    let current: InventoryItem | null = null;
    try {
      current = await deps.inventory.get(userId, itemId);
    } catch {
      current = null;
    }
    const stillAnalyzing = (current?.status ?? initialState.status) === "analyzing";
    const errorPatch: InventoryUpdate = stillAnalyzing
      ? {
          status: "draft",
          processingStage: null,
          processingError: message,
          processingWarnings: safeWarnings,
        }
      : {
          processingStage: null,
          processingError: message,
          processingWarnings: safeWarnings,
        };
    try {
      await deps.inventory.update(userId, itemId, errorPatch);
    } catch {
      // Best-effort error state; retry clearing the stage without touching status so a
      // ready item is never downgraded and the capture is not left locked.
      try {
        await deps.inventory.update(userId, itemId, { processingStage: null });
      } catch {
        // The background worker must not throw.
      }
    }
    return { processed: false, warnings };
  }
}
