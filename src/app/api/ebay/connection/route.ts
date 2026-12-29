import { connection } from "next/server";
import {
  noStoreError,
  requireEbayConnectionConfig,
  requireEbayEnvironment,
  runEbayConnectionAction,
} from "@/app/ebay/_route-helpers";
import { isEbayConnectionSetupComplete } from "@/features/ebay/connection-client";
import { getEbayAppConfig, missingEbayAppEnvVars } from "@/lib/config/server";
import { ebayConnectionSetupPatchSchema } from "@/lib/schemas";
import { requireServerUser } from "@/lib/supabase/server";
import {
  disconnectEbayConnection,
  getEbayConnection,
  saveEbayConnectionSelections,
} from "@/server/ebay/connection";
import { jsonOk, parseJsonBody } from "@/server/http";

export async function GET() {
  // connection() must stay outside the error boundary for Next prerender bailout.
  await connection();
  try {
    const { supabase, user } = await requireServerUser();
    const appConfig = getEbayAppConfig();
    const summary = appConfig.environmentConfigured
      ? await getEbayConnection(supabase, user.id, appConfig.environment)
      : null;
    return jsonOk({
      appConfigured: appConfig.oauthConfigured,
      environment: appConfig.environmentConfigured ? appConfig.environment : null,
      missingEnvVars: missingEbayAppEnvVars(appConfig, { requireRuName: true }),
      connection: summary,
      setupComplete: isEbayConnectionSetupComplete(summary),
    });
  } catch (error) {
    return noStoreError(error);
  }
}

export async function PATCH(request: Request) {
  return runEbayConnectionAction(
    request,
    "ebay.connection.update",
    async ({ supabase, userId, appConfig }) => {
      const patch = await parseJsonBody(request, ebayConnectionSetupPatchSchema);
      requireEbayConnectionConfig(appConfig);
      const summary = await saveEbayConnectionSelections({
        supabase,
        userId,
        appConfig,
        patch,
      });
      return {
        connection: summary,
        setupComplete: isEbayConnectionSetupComplete(summary),
      };
    },
  );
}

export async function DELETE(request: Request) {
  return runEbayConnectionAction(
    request,
    "ebay.connection.disconnect",
    async ({ supabase, userId, appConfig }) => {
      requireEbayEnvironment(appConfig);
      await disconnectEbayConnection(supabase, userId, appConfig.environment);
      return { disconnected: true as const };
    },
  );
}
