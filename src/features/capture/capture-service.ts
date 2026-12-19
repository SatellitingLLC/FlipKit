import type { AiAnalysisProvider } from "@/features/analysis/types";
import type { InventoryItem, InventoryRepository } from "@/features/inventory/types";
import {
  MAX_INVENTORY_TITLE_LENGTH,
  runItemAnalysisPipeline,
  type PipelineStage,
} from "@/features/inventory/pipeline";
import type { ListingGenerationProvider } from "@/features/listings/types";
import type { MarketResearchProvider } from "@/features/research/types";
import { generateSku, newId } from "@/lib/ids";
import type { PhotoRepository, PhotoRole } from "@/features/photos/types";

export type CapturePhotoInput = {
  blob: Blob;
  fileName: string;
  width: number;
  height: number;
  mimeType: string;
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

function baseNameForEnhanced(fileName: string): string {
  const stem = fileName.replace(/\.[a-z0-9]+$/i, "");
  return `${stem || "photo"}-enhanced.jpg`;
}

/**
 * Creates an inventory item, persists original + enhanced photos, then runs the
 * analysis/research/pricing/shipping/listing pipeline.
 */
export async function captureNewItem(
  deps: CaptureDeps,
  input: CaptureInput,
): Promise<CaptureResult> {
  if (input.photos.length === 0) {
    throw new Error("Add at least one photo before analyzing the item.");
  }
  if (input.photos.length > 12) {
    throw new Error("You can attach up to 12 photos per item.");
  }

  const clock = deps.now ?? (() => new Date());
  const warnings: string[] = [];
  const progress = (stage: CaptureStage) => deps.onProgress?.(stage);

  progress("saving");
  const itemId = newId();
  const createdAt = clock().toISOString();
  const fullHint = input.hint.trim();
  const initialTitle = initialItemTitle(fullHint);
  const item = await deps.inventory.create({
    id: itemId,
    userId: input.userId,
    sku: generateSku(itemId),
    title: initialTitle,
    hint: fullHint,
    status: "analyzing",
    createdAt,
    updatedAt: createdAt,
  });

  const blobById = new Map<string, Blob>();
  const originalRecords = [];

  try {
    for (let index = 0; index < input.photos.length; index += 1) {
      const photo = input.photos[index]!;
      const record = await deps.photos.save(
        input.userId,
        {
          itemId,
          parentId: null,
          role: "original",
          fileName: photo.fileName,
          mimeType: photo.mimeType || photo.blob.type || "image/jpeg",
          width: photo.width,
          height: photo.height,
          sizeBytes: photo.blob.size,
          sortOrder: index,
          storagePath: null,
        },
        photo.blob,
      );
      blobById.set(record.id, photo.blob);
      originalRecords.push(record);
    }
  } catch (error) {
    // Roll back the newly created item and any photos already persisted so a
    // failed upload/persistence write cannot leave a stuck "analyzing" duplicate.
    let cleanupFailed = false;
    try {
      await deps.photos.deleteByItem(input.userId, itemId);
    } catch {
      cleanupFailed = true;
    }
    try {
      await deps.inventory.delete(input.userId, itemId);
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

  if (input.autoEnhance) {
    progress("enhancing");
    for (const original of originalRecords) {
      const blob = blobById.get(original.id);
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
            mimeType: enhanced.mimeType || "image/jpeg",
            width: enhanced.width,
            height: enhanced.height,
            sizeBytes: enhanced.blob.size,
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
    const current = (await deps.inventory.get(input.userId, itemId)) ?? item;
    warnings.push(
      `The item and photos were saved, but analysis could not finish: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return {
      item: current.status === "analyzing" ? { ...current, status: "draft" } : current,
      warnings,
      analysisFailed: true,
    };
  }
}
