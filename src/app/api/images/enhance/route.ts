import { AppError } from "@/lib/errors";
import {
  ALLOWED_ENHANCE_MIME_TYPES,
  MAX_ENHANCE_INPUT_BYTES,
  enhanceImage,
} from "@/server/images/enhance";
import { requireServerUser } from "@/lib/supabase/server";
import { jsonError } from "@/server/http";
import { enforceUserRateLimit, RATE_LIMITS } from "@/server/rate-limit";

export async function POST(request: Request) {
  try {
    const { supabase } = await requireServerUser();
    await enforceUserRateLimit(supabase, RATE_LIMITS.imageEnhance);

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError("Send the image as multipart form data.", {
        code: "INVALID_FORM",
        status: 400,
      });
    }
    const file = form.get("file");
    if (!(file instanceof Blob)) {
      throw new AppError("Attach an image file in the 'file' field.", {
        code: "IMAGE_REQUIRED",
        status: 400,
      });
    }
    const mimeType = file.type.toLowerCase();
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
    if (file.size > MAX_ENHANCE_INPUT_BYTES) {
      throw new AppError("Image is too large. Maximum size is 4 MB.", {
        code: "IMAGE_TOO_LARGE",
        status: 413,
      });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await enhanceImage(buffer, mimeType);
    const body = new Blob([new Uint8Array(result.data)], { type: "image/jpeg" });
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": String(result.sizeBytes),
        "Cache-Control": "no-store",
        "X-FlipKit-Width": String(result.width),
        "X-FlipKit-Height": String(result.height),
        "X-FlipKit-Engine": "sharp",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
