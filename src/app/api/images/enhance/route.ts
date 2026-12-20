import { AppError } from "@/lib/errors";
import { requireServerUser } from "@/lib/supabase/server";
import { readRequestBodyWithLimit } from "@/server/ai/request-body";
import { jsonError } from "@/server/http";
import {
  ALLOWED_ENHANCE_MIME_TYPES,
  ENHANCE_INPUT_TOO_LARGE_MESSAGE,
  MAX_ENHANCE_INPUT_BYTES,
  MAX_ENHANCE_REQUEST_BYTES,
  enhanceImage,
} from "@/server/images/enhance";
import { enforceUserRateLimit, RATE_LIMITS } from "@/server/rate-limit";

export async function POST(request: Request) {
  try {
    const { supabase } = await requireServerUser();
    await enforceUserRateLimit(supabase, RATE_LIMITS.imageEnhance);

    const contentType = request.headers.get("content-type");
    const rawBody = await readRequestBodyWithLimit(
      request,
      MAX_ENHANCE_REQUEST_BYTES,
      ENHANCE_INPUT_TOO_LARGE_MESSAGE,
    );
    let form: FormData;
    try {
      // Replay the bounded bytes so multipart parsing never buffers past the limit.
      const replay = new Request("http://localhost/api/images/enhance", {
        method: "POST",
        headers: contentType ? { "content-type": contentType } : undefined,
        body: new Uint8Array(rawBody).buffer,
      });
      form = await replay.formData();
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
      throw new AppError(ENHANCE_INPUT_TOO_LARGE_MESSAGE, {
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
