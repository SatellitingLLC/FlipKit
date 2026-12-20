import type { EnhancedPhoto } from "@/features/capture/capture-service";

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 1800;
/** Kept below the 4.5 MB platform request-body limit for the enhancement upload. */
export const MAX_ENHANCE_UPLOAD_BYTES = Math.floor(3.5 * 1024 * 1024);
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

export type PreparedImage = {
  blob: Blob;
  fileName: string;
  width: number;
  height: number;
  mimeType: string;
};

function loadImageElement(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      resolve({
        source: image,
        width: image.naturalWidth,
        height: image.naturalHeight,
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This image could not be decoded. Try a JPG, PNG, or WebP file."));
    };
    image.src = url;
  });
}

/**
 * Validates, auto-orients, resizes (max 1800px), and re-encodes a photo as JPEG in the browser.
 * Keeps stored photos compact and strips metadata while preserving orientation.
 */
export async function prepareImageFile(file: File): Promise<PreparedImage> {
  const type = (file.type || "").toLowerCase();
  if (!ALLOWED_TYPES.includes(type)) {
    throw new Error(`"${file.name}" is not a supported image. Use JPG, PNG, or WebP.`);
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(`"${file.name}" is larger than 25 MB. Choose a smaller photo.`);
  }

  let source: CanvasImageSource;
  let width: number;
  let height: number;
  let cleanup: () => void = () => {};

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
      cleanup = () => bitmap.close();
    } catch {
      const fallback = await loadImageElement(file);
      source = fallback.source;
      width = fallback.width;
      height = fallback.height;
      cleanup = fallback.cleanup;
    }
  } else {
    const fallback = await loadImageElement(file);
    source = fallback.source;
    width = fallback.width;
    height = fallback.height;
    cleanup = fallback.cleanup;
  }

  try {
    if (!width || !height) throw new Error("The image has no readable dimensions.");
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not prepare this image.");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(source, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), "image/jpeg", 0.86),
    );
    if (!blob) throw new Error("Your browser could not compress this image.");
    const stem = file.name.replace(/\.[a-z0-9]+$/i, "") || "photo";
    return {
      blob,
      fileName: `${stem}.jpg`,
      width: targetWidth,
      height: targetHeight,
      mimeType: "image/jpeg",
    };
  } finally {
    cleanup();
  }
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the photo."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Calls the same-origin Sharp enhancement endpoint. Runs on the Next.js server and returns
 * a real processed JPEG; nothing is sent to a third party.
 */
export async function enhanceImageBlob(
  blob: Blob,
  fileName: string,
): Promise<EnhancedPhoto> {
  if (blob.size > MAX_ENHANCE_UPLOAD_BYTES) {
    throw new Error("Photo is too large to enhance. Maximum size is 3.5 MB.");
  }
  const form = new FormData();
  form.append("file", blob, fileName);
  let response: Response;
  try {
    response = await fetch("/api/images/enhance", { method: "POST", body: form });
  } catch {
    throw new Error("Photo enhancement is unavailable right now.");
  }
  if (!response.ok) {
    let message = "Photo enhancement failed.";
    try {
      const data = (await response.json()) as { error?: { message?: string } };
      if (data.error?.message) message = data.error.message;
    } catch {
      // Ignore non-JSON error bodies.
    }
    throw new Error(message);
  }
  const out = await response.blob();
  const width = Number(response.headers.get("x-flipkit-width")) || 0;
  const height = Number(response.headers.get("x-flipkit-height")) || 0;
  return {
    blob: out,
    width: width || 1,
    height: height || 1,
    mimeType: out.type || "image/jpeg",
  };
}
