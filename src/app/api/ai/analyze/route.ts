import { analyzeRequestSchema } from "@/lib/schemas";
import { requireServerUser } from "@/lib/supabase/server";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";
import { resolveAiProvider } from "@/server/providers";

export async function POST(request: Request) {
  try {
    await requireServerUser();
    const body = await parseJsonBody(request, analyzeRequestSchema);
    const provider = resolveAiProvider();
    const analysis = await provider.analyze({
      hint: body.hint,
      photoCount: body.photoCount,
      images: body.images,
    });
    return jsonOk({ analysis });
  } catch (error) {
    return jsonError(error);
  }
}
