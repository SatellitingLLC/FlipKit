import { researchRequestSchema } from "@/lib/schemas";
import { requireServerUser } from "@/lib/supabase/server";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";
import { resolveResearchProvider } from "@/server/providers";
import { enforceUserRateLimit, RATE_LIMITS } from "@/server/rate-limit";

export async function POST(request: Request) {
  try {
    const { supabase } = await requireServerUser();
    await enforceUserRateLimit(supabase, RATE_LIMITS.research);
    const body = await parseJsonBody(request, researchRequestSchema);
    const provider = resolveResearchProvider();
    const research = await provider.research({
      query: body.query,
      category: body.category,
      conditionGrade: body.conditionGrade,
      hint: body.hint,
    });
    return jsonOk({ research });
  } catch (error) {
    return jsonError(error);
  }
}
