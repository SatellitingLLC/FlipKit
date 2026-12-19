import { accountDeletionRequestSchema } from "@/lib/schemas";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { requireServerUser } from "@/lib/supabase/server";
import { eraseAccountData } from "@/server/account";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";

export async function DELETE(request: Request) {
  const requestId = resolveRequestId(request);
  let userId: string | undefined;
  try {
    const { supabase, user } = await requireServerUser();
    userId = user.id;
    await parseJsonBody(request, accountDeletionRequestSchema);
    const admin = createSupabaseAdminClient();
    const result = await eraseAccountData({ supabase, admin, user });
    logAuditEvent("account.erasure", {
      requestId,
      userId,
      result: "success",
      storageObjectsRemoved: result.storageObjectsRemoved,
    });
    const response = jsonOk({ deleted: true, ...result });
    response.headers.set("X-Request-Id", requestId);
    return response;
  } catch (error) {
    logAuditEvent("account.erasure", {
      requestId,
      userId: userId ?? null,
      result:
        typeof error === "object" &&
        error &&
        "code" in error &&
        typeof (error as { code?: unknown }).code === "string"
          ? (error as { code: string }).code
          : "failed",
    });
    const response = jsonError(error);
    response.headers.set("X-Request-Id", requestId);
    return response;
  }
}
