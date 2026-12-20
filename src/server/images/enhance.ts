import "server-only";
import sharp, { type Metadata } from "sharp";
import { AppError } from "@/lib/errors";

/** Keeps multipart uploads safely below the 4.5 MB Vercel request-body limit. */
export const MAX_ENHANCE_INPUT_BYTES = Math.floor(3.5 * 1024 * 1024);
export const MAX_ENHANCE_REQUEST_BYTES = 4 * 1024 * 1024;
export const ENHANCE_INPUT_TOO_LARGE_MESSAGE =
  "Image is too large. Maximum size is 3.5 MB.";
export const ALLOWED_ENHANCE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type SupportedImageFormat = "jpeg" | "png" | "webp";

const MIME_TO_FORMAT: Record<string, SupportedImageFormat> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

export type EnhancedImageResult = {
  data: Buffer;
  width: number;
  height: number;
  sizeBytes: number;
  inputFormat: string | null;
};

/**
 * Validates declared MIME type and real image container format from Sharp metadata
 * before any full decode. Rejects spoofed content types plus GIF/AVIF/etc.
 */
export async function validateImageFormat(
  input: Buffer,
  declaredMimeType: string,
): Promise<SupportedImageFormat> {
  const normalizedMime = declaredMimeType.trim().toLowerCase();
  const expectedFormat = MIME_TO_FORMAT[normalizedMime];
  if (!expectedFormat) {
    throw new AppError("Unsupported image type. Use JPEG, PNG, or WebP.", {
      code: "UNSUPPORTED_IMAGE",
      status: 415,
    });
  }
  let metadata: Metadata;
  try {
    metadata = await sharp(input, {
      failOn: "error",
      limitInputPixels: 50_000_000,
    }).metadata();
  } catch (error) {
    throw new AppError(
      "The image could not be read. Try a different JPEG, PNG, or WebP file.",
      {
        code: "IMAGE_PROCESSING_FAILED",
        status: 422,
        cause: error,
      },
    );
  }
  const format = metadata.format;
  if (format !== "jpeg" && format !== "png" && format !== "webp") {
    throw new AppError("Unsupported image format. Use JPEG, PNG, or WebP.", {
      code: "UNSUPPORTED_IMAGE",
      status: 415,
    });
  }
  if (format !== expectedFormat) {
    throw new AppError(
      "The image content does not match its declared file type. Use a real JPEG, PNG, or WebP file.",
      {
        code: "UNSUPPORTED_IMAGE",
        status: 415,
      },
    );
  }
  return format;
}

/**
 * Server-side photo enhancement powered by Sharp:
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
    throw new AppError(ENHANCE_INPUT_TOO_LARGE_MESSAGE, {
      code: "IMAGE_TOO_LARGE",
      status: 413,
    });
  }

  const inputFormat = await validateImageFormat(input, mimeType);
  try {
    const { data, info } = await sharp(input, {
      failOn: "none",
      limitInputPixels: 50_000_000,
    })
      .rotate()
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
      inputFormat,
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
