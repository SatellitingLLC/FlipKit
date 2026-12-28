import {
  buildPublicSharePayload,
  normalizePublicShareToken,
  parsePublicSharePlatform,
  parsePublicShareRpcPayload,
} from "@/features/public-share/public-share";
import { NotFoundError } from "@/lib/errors";
import { getPublicSupabaseClient } from "@/lib/supabase/public";
import { jsonError, jsonOk } from "@/server/http";

type Context = { params: Promise<{ token: string; platform: string }> };

const NOT_FOUND_MESSAGE = "Public item not found.";

async function resolveRouteParams(
  context: Context | undefined,
): Promise<{ token?: string; platform?: string }> {
  try {
    return (await context?.params) ?? {};
  } catch {
    return {};
  }
}

export async function GET(request: Request, context: Context) {
  try {
    const params = await resolveRouteParams(context);
    const token = normalizePublicShareToken(params.token);
    const platform = parsePublicSharePlatform(params.platform);
    if (!token || !platform) {
      throw new NotFoundError(NOT_FOUND_MESSAGE);
    }

    const supabase = getPublicSupabaseClient();
    const { data, error } = await supabase.rpc("get_public_item_share", {
      p_token: token,
    });
    const record = error || !data ? null : parsePublicShareRpcPayload(data);
    if (!record) {
      throw new NotFoundError(NOT_FOUND_MESSAGE);
    }

    const payload = buildPublicSharePayload(record, {
      platform,
      token,
      origin: new URL(request.url).origin,
    });
    const response = jsonOk(payload);
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  } catch (error) {
    const response = jsonError(error);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }
}
