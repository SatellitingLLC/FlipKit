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
import { MAX_INVENTORY_TITLE_LENGTH } from "@/features/inventory/pipeline";
import { generateSku, newId } from "@/lib/ids";
import type { PhotoRecord, PhotoRepository } from "@/features/photos/types";

export type CapturePhotoInput = {
  blob: Blob;
  fileName: string;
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
