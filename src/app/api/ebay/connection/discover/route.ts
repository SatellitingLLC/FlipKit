import {
  requireEbayConnectionConfig,
  runEbayConnectionAction,
} from "@/app/ebay/_route-helpers";
import { refreshEbayConnectionSetup } from "@/server/ebay/connection";

export async function POST(request: Request) {
  return runEbayConnectionAction(
    request,
    "ebay.connection.discover",
    async ({ supabase, userId, appConfig }) => {
      requireEbayConnectionConfig(appConfig);
      return refreshEbayConnectionSetup({ supabase, userId, appConfig });
    },
  );
}
