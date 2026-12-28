import "server-only";
import sharp from "sharp";
import type { AnalysisImageInput } from "@/features/analysis/types";
import type { PhotoRecord, PhotoRepository } from "@/features/photos/types";
import { groupPhotoSlots } from "@/features/photos/types";
import { AppError, ValidationError } from "@/lib/errors";
import { validateImageFormat } from "@/server/images/enhance";

/** JSON analysis requests only carry ids/hint; reject anything larger than this. */
export const MAX_ANALYZE_REQUEST_BYTES = 64 * 1024;
export const ANALYZE_REQUEST_TOO_LARGE_MESSAGE =
  "Analysis request is too large. Send the saved item and photo IDs instead of image data.";
export const MAX_ANALYSIS_PHOTOS = 4;
/** Total data-URL budget for server-generated AI thumbnails (well below the 4.5 MB limit). */
export const MAX_ANALYSIS_TOTAL_DATA_URL_CHARS = 3_000_000;
export const MAX_ANALYSIS_THUMBNAIL_DIMENSION = 1024;
export const ANALYSIS_IMAGES_TOO_LARGE_MESSAGE =
  "The selected photos are too large to analyze together. Select fewer photos and try again.";

const THUMBNAIL_TIERS = [
  { dimension: 1024, quality: 72 },
  { dimension: 768, quality: 60 },
  { dimension: 640, quality: 50 },
] as const;

type PhotoSource = Pick<PhotoRepository, "listByItem" | "getBlob">;

function selectPhotos(photos: PhotoRecord[], photoIds: readonly string[]): PhotoRecord[] {
  if (photoIds.length > 0) {
    const byId = new Map(photos.map((photo) => [photo.id, photo]));
    const selected: PhotoRecord[] = [];
    const seen = new Set<string>();
    for (const id of photoIds) {
      if (seen.has(id)) continue;
      const photo = byId.get(id);
      if (!photo) {
        throw new ValidationError(
          "One or more selected photos were not found for this item.",
        );
      }
      seen.add(id);
      selected.push(photo);
    }
    return selected.slice(0, MAX_ANALYSIS_PHOTOS);
  }
  // Seller photos take priority; stock photos are only a fallback when the item
  // has no seller originals at all.
  const slots = groupPhotoSlots(photos);
  const sellerSlots = slots.filter((slot) => slot.original.role === "original");
  const fallbackSlots = slots.filter((slot) => slot.original.role === "stock");
  const candidates = sellerSlots.length > 0 ? sellerSlots : fallbackSlots;
  return candidates.slice(0, MAX_ANALYSIS_PHOTOS).map((slot) => slot.display);
}

async function encodeThumbnail(
  buffer: Buffer,
  dimension: number,
  quality: number,
): Promise<Buffer> {
  try {
    return await sharp(buffer, {
      failOn: "none",
      limitInputPixels: 50_000_000,
    })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({
        width: dimension,
        height: dimension,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
  } catch (error) {
    throw new AppError(
      "The image could not be processed. Try a different JPEG, PNG, or WebP photo.",
      {
        code: "IMAGE_PROCESSING_FAILED",
        status: 422,
        cause: error,
      },
    );
  }
}

/**
 * Loads the authenticated user's persisted private photos by id, validates their real
 * image format, and turns them into small JPEG thumbnails for vision providers.
 * The browser never uploads base64 image stacks.
 */
export async function loadAnalysisImages(
  photosRepo: PhotoSource,
  userId: string,
  itemId: string,
  photoIds: readonly string[] = [],
): Promise<AnalysisImageInput[]> {
  const photos = await photosRepo.listByItem(userId, itemId);
  const selected = selectPhotos(photos, photoIds);
  if (selected.length === 0) {
    throw new ValidationError("Add at least one photo before running AI photo analysis.");
  }

  const buffers: Buffer[] = [];
  for (const photo of selected) {
    const blob = await photosRepo.getBlob(photo);
    if (!blob || blob.size === 0) {
      throw new ValidationError(
        "One or more selected photos could not be loaded for analysis. Try again.",
      );
    }
    const buffer = Buffer.from(await blob.arrayBuffer());
    if (buffer.length === 0) {
      throw new ValidationError(
        "One or more selected photos could not be loaded for analysis. Try again.",
      );
    }
    await validateImageFormat(buffer, blob.type || "image/jpeg");
    buffers.push(buffer);
  }

  for (const tier of THUMBNAIL_TIERS) {
    const images: AnalysisImageInput[] = [];
    let totalChars = 0;
    for (const buffer of buffers) {
      const thumbnail = await encodeThumbnail(buffer, tier.dimension, tier.quality);
      const dataUrl = `data:image/jpeg;base64,${thumbnail.toString("base64")}`;
      totalChars += dataUrl.length;
      images.push({ mimeType: "image/jpeg", dataUrl });
    }
    if (totalChars <= MAX_ANALYSIS_TOTAL_DATA_URL_CHARS) return images;
  }

  throw new AppError(ANALYSIS_IMAGES_TOO_LARGE_MESSAGE, {
    code: "ANALYSIS_IMAGES_TOO_LARGE",
    status: 413,
  });
}
