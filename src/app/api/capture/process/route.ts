import { after } from "next/server";
import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";
import { SupabasePhotoRepository } from "@/features/photos/supabase-repository";
import { getEbayAppConfig } from "@/lib/config/server";
import { NotFoundError, errorMessage } from "@/lib/errors";
import { captureProcessRequestSchema } from "@/lib/schemas";
import { requireServerUser } from "@/lib/supabase/server";
import { processPendingCapture } from "@/server/capture/process-capture";
import { EbayStockPhotoProvider } from "@/server/ebay/stock-photos";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";
import {
  resolveAiProvider,
  resolveListingProvider,
  resolveResearchProvider,
} from "@/server/providers";
import { enforceUserRateLimit, RATE_LIMITS } from "@/server/rate-limit";

export const maxDuration = 300;

const MAX_PROCESSING_ERROR_LENGTH = 1000;
const STALE_CAPTURE_CLAIM_MS = 10 * 60_000;

function resolveCaptureProviders() {
  const ai = resolveAiProvider();
  const research = resolveResearchProvider();
  const listing = resolveListingProvider();
  const ebayConfig = getEbayAppConfig();
  const stockPhotos =
    ebayConfig.researchConfigured && ebayConfig.clientId && ebayConfig.clientSecret
      ? new EbayStockPhotoProvider({
          environment: ebayConfig.environment,
          clientId: ebayConfig.clientId,
          clientSecret: ebayConfig.clientSecret,
          marketplaceId: ebayConfig.marketplaceId,
        })
      : undefined;
  return { ai, research, listing, stockPhotos };
}

async function resolveProvidersOrMarkDraft(
  inventory: SupabaseInventoryRepository,
  userId: string,
  itemId: string,
): Promise<ReturnType<typeof resolveCaptureProviders>> {
  try {
    return resolveCaptureProviders();
  } catch (error) {
    const message = errorMessage(error, "Capture processing is unavailable.").slice(
      0,
      MAX_PROCESSING_ERROR_LENGTH,
    );
    try {
      await inventory.update(userId, itemId, {
        status: "draft",
        processingStage: null,
        processingError: message,
      });
    } catch {
      // Best-effort recovery so the item is not left locked in "analyzing".
    }
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireServerUser();
    await enforceUserRateLimit(supabase, RATE_LIMITS.captureProcess);
    const body = await parseJsonBody(request, captureProcessRequestSchema);

    const inventory = new SupabaseInventoryRepository(supabase);
    const item = await inventory.get(user.id, body.itemId);
    if (!item) {
      throw new NotFoundError("Inventory item not found.");
    }
    if (item.status !== "analyzing") {
      return jsonOk({ started: false, itemId: item.id, status: item.status });
    }

    const providers = await resolveProvidersOrMarkDraft(inventory, user.id, item.id);

    const staleBeforeIso = new Date(Date.now() - STALE_CAPTURE_CLAIM_MS).toISOString();
    const claimed = await inventory.claimCaptureProcessing(user.id, item.id, {
      stages: ["queued"],
      nextStage: "starting",
      staleBeforeIso,
    });
    if (!claimed) {
      return jsonOk({ started: false, itemId: item.id });
    }

    const photos = new SupabasePhotoRepository(supabase);

    after(async () => {
      try {
        await processPendingCapture(
          {
            inventory,
            photos,
            ai: providers.ai,
            research: providers.research,
            listing: providers.listing,
            stockPhotos: providers.stockPhotos,
            enforceRateLimit: async (kind) => {
              const policy =
                kind === "analysis"
                  ? RATE_LIMITS.aiAnalyze
                  : kind === "research"
                    ? RATE_LIMITS.research
                    : kind === "listing"
                      ? RATE_LIMITS.listingsGenerate
                      : RATE_LIMITS.imageEnhance;
              await enforceUserRateLimit(supabase, policy);
            },
          },
          { userId: user.id, itemId: item.id },
        );
      } catch (error) {
        if (process.env.NODE_ENV !== "test") {
          console.error(
            "[flipkit] Capture worker failed:",
            error instanceof Error ? error.name : "unknown error",
          );
        }
      }
    });

    return jsonOk({ started: true, itemId: item.id });
  } catch (error) {
    return jsonError(error);
  }
}
