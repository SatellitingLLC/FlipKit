import { generateListingRequestSchema } from "@/lib/schemas";
import { requireServerUser } from "@/lib/supabase/server";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";
import { resolveListingProvider } from "@/server/providers";

export async function POST(request: Request) {
  try {
    await requireServerUser();
    const body = await parseJsonBody(request, generateListingRequestSchema);
    const provider = resolveListingProvider();
    const listing = await provider.generate(body.item);
    return jsonOk({ listing });
  } catch (error) {
    return jsonError(error);
  }
}
