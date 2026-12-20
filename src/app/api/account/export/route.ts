import { requireServerUser } from "@/lib/supabase/server";
import { exportAccountData } from "@/server/account";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import { jsonError, jsonOk } from "@/server/http";

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);
  let userId: string | undefined;
  try {
    const { supabase, user } = await requireServerUser();
    userId = user.id;
    const data = await exportAccountData(supabase, user);
    logAuditEvent("account.export", {
      requestId,
      userId,
      result: "success",
      items: data.items.length,
      photos: data.photos.length,
    });
    const response = jsonOk(data);
    response.headers.set("X-Request-Id", requestId);
    return response;
  } catch (error) {
    logAuditEvent("account.export", {
      requestId,
      userId: userId ?? null,
      result: "failed",
    });
    const response = jsonError(error);
    response.headers.set("X-Request-Id", requestId);
    return response;
  }
}
