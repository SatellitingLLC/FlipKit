import {
  normalizePublicShareToken,
  parsePublicSharePlatform,
} from "@/features/public-share/public-share";
import { NotFoundError } from "@/lib/errors";
import { getPublicSupabaseClient } from "@/lib/supabase/public";
import { jsonError } from "@/server/http";

type Context = {
  params: Promise<{ token: string; platform: string; photoId: string }>;
};

const PHOTO_BUCKET = "item-photos";
const NOT_FOUND_MESSAGE = "Public photo not found.";
const PHOTO_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const EXTENSION_CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
const EXTENSION_BY_CONTENT_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

async function resolveRouteParams(
  context: Context | undefined,
): Promise<{ token?: string; platform?: string; photoId?: string }> {
  try {
    return (await context?.params) ?? {};
  } catch {
    return {};
  }
}

function resolveContentType(blobType: string | undefined, storagePath: string): string {
  const declared = blobType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (PHOTO_CONTENT_TYPES.has(declared)) return declared;
  const extension = storagePath.toLowerCase().split(".").pop() ?? "";
  return EXTENSION_CONTENT_TYPES[extension] ?? "application/octet-stream";
}

function safePhotoFilename(photoId: string, contentType: string): string {
  const extension = EXTENSION_BY_CONTENT_TYPE[contentType] ?? "bin";
  const safeId = photoId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) || "photo";
  return `photo-${safeId}.${extension}`;
}

export async function GET(_request: Request, context: Context) {
  try {
    const params = await resolveRouteParams(context);
    const token = normalizePublicShareToken(params.token);
    const platform = parsePublicSharePlatform(params.platform);
    const photoId = typeof params.photoId === "string" ? params.photoId.trim() : "";
    if (!token || !platform || !photoId) {
      throw new NotFoundError(NOT_FOUND_MESSAGE);
    }

    const supabase = getPublicSupabaseClient();
    const { data: storagePath, error } = await supabase.rpc(
      "get_public_share_photo_path",
      {
        p_token: token,
        p_photo_id: photoId,
      },
    );
    if (error || typeof storagePath !== "string" || storagePath.trim().length === 0) {
      throw new NotFoundError(NOT_FOUND_MESSAGE);
    }

    const { data: blob, error: downloadError } = await supabase.storage
      .from(PHOTO_BUCKET)
      .download(storagePath);
    if (downloadError || !blob) {
      throw new NotFoundError(NOT_FOUND_MESSAGE);
    }

    const contentType = resolveContentType(blob.type, storagePath);
    return new Response(blob, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `inline; filename="${safePhotoFilename(photoId, contentType)}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (error) {
    const response = jsonError(error);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }
}
