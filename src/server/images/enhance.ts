import "server-only";
import sharp from "sharp";
import { AppError } from "@/lib/errors";

// Keep request bodies below Vercel's ~4.5 MB serverless payload limit.
export const MAX_ENHANCE_INPUT_BYTES = 4 * 1024 * 1024;
export const ALLOWED_ENHANCE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type EnhancedImageResult = {
  data: Buffer;
  width: number;
  height: number;
  sizeBytes: number;
  inputFormat: string | null;
};

/**
 * Real local photo enhancement powered by Sharp:
 * EXIF auto-rotate, flatten transparency, cap at 2000px, lift exposure and color slightly,
 * gently sharpen, and encode an optimized JPEG. Originals are never modified.
 */
export async function enhanceImage(
  input: Buffer,
  mimeType: string,
): Promise<EnhancedImageResult> {
  if (
    !ALLOWED_ENHANCE_MIME_TYPES.includes(
      mimeType as (typeof ALLOWED_ENHANCE_MIME_TYPES)[number],
    )
  ) {
    throw new AppError("Unsupported image type. Use JPEG, PNG, or WebP.", {
      code: "UNSUPPORTED_IMAGE",
      status: 415,
    });
  }
  if (input.length === 0) {
    throw new AppError("The uploaded image is empty.", {
      code: "EMPTY_IMAGE",
      status: 400,
    });
  }
  if (input.length > MAX_ENHANCE_INPUT_BYTES) {
    throw new AppError("Image is too large. Maximum size is 4 MB.", {
      code: "IMAGE_TOO_LARGE",
      status: 413,
    });
  }

  try {
    const pipeline = sharp(input, {
      failOn: "none",
      limitInputPixels: 50_000_000,
    }).rotate();
    const metadata = await pipeline.metadata();
    const { data, info } = await pipeline
      .flatten({ background: "#ffffff" })
      .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
      .modulate({ brightness: 1.06, saturation: 1.08 })
      .linear(1.04, -4)
      .sharpen({ sigma: 0.8 })
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });

    return {
      data,
      width: info.width,
      height: info.height,
      sizeBytes: info.size,
      inputFormat: metadata.format ?? null,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      "The image could not be processed. Try a different JPEG, PNG, or WebP file.",
      {
        code: "IMAGE_PROCESSING_FAILED",
        status: 422,
        cause: error,
      },
    );
  }
}
