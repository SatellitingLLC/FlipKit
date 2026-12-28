import type { AiAnalysisProvider } from "@/features/analysis/types";
import {
  MAX_CAPTURE_PHOTOS,
  resolvedConditionPreference,
  type CaptureFlow,
  type ConditionPreference,
} from "@/features/capture/capture-flow";
import type {
  InventoryCreateInput,
  InventoryItem,
  InventoryRepository,
} from "@/features/inventory/types";
import {
  MAX_INVENTORY_TITLE_LENGTH,
  runItemAnalysisPipeline,
  type PipelineStage,
} from "@/features/inventory/pipeline";
import type { ListingGenerationProvider } from "@/features/listings/types";
import type { MarketResearchProvider } from "@/features/research/types";
import { generateSku, newId } from "@/lib/ids";
import type { PhotoRecord, PhotoRepository, PhotoRole } from "@/features/photos/types";

export type CapturePhotoInput = {
  blob: Blob;
  fileName: string;
};

export type EnhancedPhoto = {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
};

export type CaptureDeps = {
  inventory: InventoryRepository;
  photos: PhotoRepository;
  ai: AiAnalysisProvider;
  research: MarketResearchProvider;
  listing: ListingGenerationProvider;
  /** Calls the same-origin Sharp enhancement endpoint (or a test double). */
  enhancePhoto: (blob: Blob, fileName: string) => Promise<EnhancedPhoto>;
  /**
   * @deprecated Photos are persisted first and loaded server-side by id; retained only so
   * existing callers/tests can pass it without type errors. It is never called.
   */
  toDataUrl?: (blob: Blob) => Promise<string>;
  now?: () => Date;
  onProgress?: (stage: CaptureStage) => void;
};

export const MAX_INITIAL_TITLE_LENGTH = MAX_INVENTORY_TITLE_LENGTH;
/** Matches the capture_hint DB/schema limit. */
export const MAX_CAPTURE_HINT_LENGTH = 240;

export function clampCaptureHint(hint: string): string {
  return hint.trim().slice(0, MAX_CAPTURE_HINT_LENGTH);
}

export function initialItemTitle(hint: string): string {
  const trimmed = hint.trim();
  if (!trimmed) return "Untitled item";
  const clamped = trimmed.slice(0, MAX_INITIAL_TITLE_LENGTH).trim();
  return clamped || "Untitled item";
}

export type CaptureStage = "saving" | "enhancing" | "analyzing" | PipelineStage;

export type CaptureInput = {
  userId: string;
  hint: string;
  photos: CapturePhotoInput[];
  autoEnhance: boolean;
};

export type CaptureResult = {
  item: InventoryItem;
  warnings: string[];
  analysisFailed: boolean;
};

export type PendingCaptureDeps = {
  inventory: InventoryRepository;
  photos: PhotoRepository;
  now?: () => Date;
};

export type PendingCaptureInput = {
  userId: string;
  hint: string;
  photos: CapturePhotoInput[];
  captureFlow: CaptureFlow;
  conditionPreference: ConditionPreference;
  stockPhotosEnabled: boolean;
  autoEnhance: boolean;
};

export type PendingCaptureResult = {
  item: InventoryItem;
};

function baseNameForEnhanced(fileName: string): string {
  const stem = fileName.replace(/\.[a-z0-9]+$/i, "");
  return `${stem || "photo"}-enhanced.jpg`;
}

function validateCapturePhotos(photos: CapturePhotoInput[]): void {
  if (photos.length === 0) {
    throw new Error("Add at least one photo before analyzing the item.");
  }
  if (photos.length > MAX_CAPTURE_PHOTOS) {
    throw new Error(`You can attach up to ${MAX_CAPTURE_PHOTOS} photos per item.`);
  }
}

async function createItemWithOriginalPhotos(
  deps: { inventory: InventoryRepository; photos: PhotoRepository },
  params: {
    itemId: string;
    userId: string;
    createInput: InventoryCreateInput;
    photos: CapturePhotoInput[];
  },
): Promise<{ item: InventoryItem; originalRecords: PhotoRecord[] }> {
  const item = await deps.inventory.create(params.createInput);
  const originalRecords: PhotoRecord[] = [];

  try {
    for (let index = 0; index < params.photos.length; index += 1) {
      const photo = params.photos[index]!;
      const record = await deps.photos.save(
        params.userId,
        {
          itemId: params.itemId,
          parentId: null,
          role: "original",
          fileName: photo.fileName,
          sortOrder: index,
          storagePath: null,
        },
        photo.blob,
      );
      originalRecords.push(record);
    }
  } catch (error) {
    // Roll back the newly created item and any photos already persisted so a
    // failed upload/persistence write cannot leave a stuck "analyzing" duplicate.
    let cleanupFailed = false;
    try {
      await deps.photos.deleteByItem(params.userId, params.itemId);
    } catch {
      cleanupFailed = true;
    }
    try {
      await deps.inventory.delete(params.userId, params.itemId);
    } catch {
      cleanupFailed = true;
    }
    if (cleanupFailed) {
      throw new Error(
        "Could not save the item's photos, and cleanup did not finish. Refresh your inventory before trying again.",
        { cause: error },
      );
    }
    throw new Error(
      "Could not save the item's photos. The partial capture was rolled back — please try again.",
      { cause: error },
    );
  }

  return { item, originalRecords };
}

/**
 * Creates the inventory item and persists its original photos as a queued async
 * capture. No AI analysis, enhancement, or pipeline work runs here — the client
 * triggers POST /api/capture/process, which runs processPendingCapture in the
 * background after the response is sent.
 */
export async function createPendingCapture(
  deps: PendingCaptureDeps,
  input: PendingCaptureInput,
): Promise<PendingCaptureResult> {
  validateCapturePhotos(input.photos);

  const clock = deps.now ?? (() => new Date());
  const itemId = newId();
  const createdAt = clock().toISOString();
  const fullHint = clampCaptureHint(input.hint);
  const initialTitle = initialItemTitle(fullHint);
  const captureFlow = input.captureFlow;
  const conditionPreference = resolvedConditionPreference(
    captureFlow,
    input.conditionPreference,
  );
  const stockPhotosEnabled = captureFlow === "stock_photos" && input.stockPhotosEnabled;

  const { item } = await createItemWithOriginalPhotos(deps, {
    itemId,
    userId: input.userId,
    photos: input.photos,
    createInput: {
      id: itemId,
      userId: input.userId,
      sku: generateSku(itemId),
      title: initialTitle,
      hint: fullHint,
      status: "analyzing",
      captureFlow,
      conditionPreference,
      stockPhotosEnabled,
      autoEnhance: input.autoEnhance,
      captureHint: fullHint,
      processingStage: "queued",
      processingError: null,
      processingWarnings: [],
      publicToken: crypto.randomUUID(),
      createdAt,
      updatedAt: createdAt,
    },
  });

  return { item };
}

/**
 * Creates an inventory item, persists original + enhanced photos, then runs the
 * analysis/research/pricing/shipping/listing pipeline.
 */
export async function captureNewItem(
  deps: CaptureDeps,
  input: CaptureInput,
): Promise<CaptureResult> {
  validateCapturePhotos(input.photos);

  const clock = deps.now ?? (() => new Date());
  const warnings: string[] = [];
  const progress = (stage: CaptureStage) => deps.onProgress?.(stage);

  progress("saving");
  const itemId = newId();
  const createdAt = clock().toISOString();
  const fullHint = clampCaptureHint(input.hint);
  const initialTitle = initialItemTitle(fullHint);

  const { item, originalRecords } = await createItemWithOriginalPhotos(deps, {
    itemId,
    userId: input.userId,
    photos: input.photos,
    createInput: {
      id: itemId,
      userId: input.userId,
      sku: generateSku(itemId),
      title: initialTitle,
      hint: fullHint,
      status: "analyzing",
      captureFlow: "photo_only",
      conditionPreference: "auto",
      stockPhotosEnabled: false,
      autoEnhance: input.autoEnhance,
      captureHint: fullHint,
      processingStage: null,
      processingError: null,
      processingWarnings: [],
      publicToken: crypto.randomUUID(),
      createdAt,
      updatedAt: createdAt,
    },
  });

  if (input.autoEnhance) {
    progress("enhancing");
    for (let index = 0; index < originalRecords.length; index += 1) {
      const original = originalRecords[index]!;
      const blob = input.photos[index]?.blob;
      if (!blob) continue;
      try {
        const enhanced = await deps.enhancePhoto(blob, original.fileName);
        await deps.photos.save(
          input.userId,
          {
            itemId,
            parentId: original.id,
            role: "enhanced" satisfies PhotoRole,
            fileName: baseNameForEnhanced(original.fileName),
            sortOrder: original.sortOrder,
            storagePath: null,
          },
          enhanced.blob,
        );
      } catch (error) {
        warnings.push(
          `Photo "${original.fileName}" could not be enhanced: ${error instanceof Error ? error.message : "unknown error"}. The original was kept.`,
        );
      }
    }
  }

  // Photos are already persisted privately; live analysis loads them server-side by id
  // instead of shipping a large base64 image stack through the request body.
  const analysisPhotoIds = originalRecords.slice(0, 4).map((record) => record.id);

  try {
    const result = await runItemAnalysisPipeline(
      {
        inventory: deps.inventory,
        ai: deps.ai,
        research: deps.research,
        listing: deps.listing,
        now: deps.now,
        onProgress: (stage) => progress(stage),
      },
      {
        item,
        hint: fullHint,
        photoCount: originalRecords.length,
        photoIds: analysisPhotoIds,
        regenerateListing: true,
        preservePrice: false,
      },
    );
    return {
      item: result.item,
      warnings: [...warnings, ...result.warnings],
      analysisFailed: false,
    };
  } catch (error) {
    let current =
      (await deps.inventory.get(input.userId, itemId).catch(() => null)) ?? item;
    warnings.push(
      `The item and photos were saved, but analysis could not finish: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    if (current.status === "analyzing") {
      try {
        current = await deps.inventory.update(input.userId, itemId, { status: "draft" });
      } catch {
        current = { ...current, status: "draft" };
      }
    }
    return {
      item: current,
      warnings,
      analysisFailed: true,
    };
  }
}
