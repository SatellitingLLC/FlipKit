import { SupabasePhotoRepository } from "@/features/photos/supabase-repository";
import { analyzeRequestSchema } from "@/lib/schemas";
import { requireServerUser } from "@/lib/supabase/server";
import {
  ANALYZE_REQUEST_TOO_LARGE_MESSAGE,
  MAX_ANALYZE_REQUEST_BYTES,
  loadAnalysisImages,
} from "@/server/ai/analyze-images";
import { parseJsonBodyWithLimit } from "@/server/ai/request-body";
import { jsonError, jsonOk } from "@/server/http";
import { resolveAiProvider } from "@/server/providers";
import { enforceUserRateLimit, RATE_LIMITS } from "@/server/rate-limit";

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireServerUser();
    await enforceUserRateLimit(supabase, RATE_LIMITS.aiAnalyze);
    const body = await parseJsonBodyWithLimit(request, analyzeRequestSchema, {
      maxBytes: MAX_ANALYZE_REQUEST_BYTES,
      tooLargeMessage: ANALYZE_REQUEST_TOO_LARGE_MESSAGE,
    });
    const photosRepo = new SupabasePhotoRepository(supabase);
    const images = await loadAnalysisImages(
      photosRepo,
      user.id,
      body.itemId,
      body.photoIds,
    );
    const provider = resolveAiProvider();
    const analysis = await provider.analyze({
      hint: body.hint,
      photoCount: body.photoCount || images.length,
      images,
      itemId: body.itemId,
      photoIds: body.photoIds,
    });
    return jsonOk({ analysis });
  } catch (error) {
    return jsonError(error);
  }
}
