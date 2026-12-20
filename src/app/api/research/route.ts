import { researchRequestSchema } from "@/lib/schemas";
import { requireServerUser } from "@/lib/supabase/server";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";
import { resolveResearchProvider } from "@/server/providers";

export async function POST(request: Request) {
  try {
    await requireServerUser();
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
