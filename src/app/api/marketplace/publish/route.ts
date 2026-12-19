import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";
import { SupabasePhotoRepository } from "@/features/photos/supabase-repository";
import { groupPhotoSlots } from "@/features/photos/types";
import type { MarketplacePublication } from "@/features/listings/types";
import { publishRequestSchema } from "@/lib/schemas";
import { AppError, NotFoundError, ProviderRequestError } from "@/lib/errors";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";
import { assertAuthorizedEbaySeller } from "@/server/ebay/authorization";
import {
  claimItemForPublish,
  createPublishClaim,
  hasRecordedLivePublication,
  isActivePublishClaim,
  releasePublishClaim,
} from "@/server/ebay/publish-claim";
import { resolveMarketplaceAdapter } from "@/server/providers";
import { requireServerUser } from "@/lib/supabase/server";

const PHOTO_BUCKET = "item-photos";
/** Short-lived signed URLs give eBay only a brief fetch window for image download. */
export const SIGNED_URL_TTL_SECONDS = 15 * 60;

export async function POST(request: Request) {
  let supabase: SupabaseClient | null = null;
  let claim: MarketplacePublication | null = null;
  let claimUserId: string | null = null;
  let claimItemId: string | null = null;
  let previousPublication: MarketplacePublication | null = null;
  let imageUrls: string[] = [];
  try {
    // Publishing always requires a server-verified user.
    const server = await requireServerUser();
    supabase = server.supabase;
    const { user } = server;
    // Resolve the adapter first so explicit demo mode works without a seller
    // allowlist, while live seller-token operations stay fail-closed.
    const adapter = resolveMarketplaceAdapter();
    if (adapter.mode === "live") {
      assertAuthorizedEbaySeller(user);
    }
    const body = await parseJsonBody(request, publishRequestSchema);
    if (
      adapter.mode === "live" &&
      (body.listing.demo || body.listing.source === "demo")
    ) {
      throw new AppError(
        "This listing draft is demo-only and cannot be published to live eBay. Create a live listing draft or convert the draft to manual/live content before publishing.",
        { code: "EBAY_DEMO_DRAFT_LIVE_PUBLISH", status: 400 },
      );
    }

    const inventory = new SupabaseInventoryRepository(supabase);
    const item = await inventory.get(user.id, body.itemId);
    if (!item) throw new NotFoundError("Inventory item not found.");

    if (adapter.mode === "live" && hasRecordedLivePublication(item.publication)) {
      // Return authoritative persisted state instead of leaving the UI stuck on an
      // already-recorded conflict; direct adapter republish remains a 409 guard.
      return jsonOk({
        publication: item.publication,
        item,
        alreadyPublished: true,
      });
    }

    const now = new Date();
    if (isActivePublishClaim(item.publication, now)) {
      throw new AppError(
        "A publish attempt is already in progress for this item. Wait for it to finish, then refresh and try again.",
        { code: "EBAY_PUBLISH_IN_PROGRESS", status: 409 },
      );
    }
    const nextClaim = createPublishClaim(now);
    const claimed = await claimItemForPublish(supabase, user.id, item, nextClaim, now);
    if (!claimed) {
      throw new AppError(
        "A publish attempt is already in progress for this item. Wait for it to finish, then refresh and try again.",
        { code: "EBAY_PUBLISH_IN_PROGRESS", status: 409 },
      );
    }
    claim = nextClaim;
    claimUserId = user.id;
    claimItemId = item.id;
    previousPublication = item.publication ?? null;

    // Demo publishing never contacts eBay, so only live publishes need signed photo URLs.
    if (adapter.mode === "live") {
      const photosRepo = new SupabasePhotoRepository(supabase, PHOTO_BUCKET);
      const photos = await photosRepo.listByItem(user.id, item.id);
      const slots = groupPhotoSlots(photos).slice(0, 24);
      const paths = slots
        .map((slot) => slot.display.storagePath)
        .filter((path): path is string => Boolean(path));

      if (paths.length > 0) {
        const { data, error } = await supabase.storage
          .from(PHOTO_BUCKET)
          .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);
        if (error) {
          throw new ProviderRequestError(
            "Could not prepare marketplace photo URLs for publishing. Try again or check the item photos.",
            500,
          );
        }
        const urlByPath = new Map<string, string>();
        for (const entry of data ?? []) {
          if (entry.path && entry.signedUrl) urlByPath.set(entry.path, entry.signedUrl);
        }
        imageUrls = paths
          .map((path) => urlByPath.get(path))
          .filter((url): url is string => Boolean(url));
      }
    }

    const publication = await adapter.publish({
      item: { ...item, listing: body.listing },
      listing: body.listing,
      imageUrls,
    });
    // Drop the short-lived signed URLs immediately once the adapter has finished.
    imageUrls = [];

    // The route is the sole persistence owner: persist authoritative publication and
    // listed state on the server before responding.
    const lockedStatus = item.status === "sold" || item.status === "archived";
    const nextStatus = lockedStatus
      ? item.status
      : publication.mode === "demo"
        ? "demo_listed"
        : "listed";
    const updated = await inventory.update(user.id, item.id, {
      publication,
      listing: { ...body.listing, status: "ready" },
      listingPriceCents: body.listing.priceCents,
      status: nextStatus,
    });
    claim = null;
    return jsonOk({ publication, item: updated });
  } catch (error) {
    if (claim && supabase && claimUserId && claimItemId) {
      await releasePublishClaim(
        supabase,
        claimUserId,
        claimItemId,
        claim,
        previousPublication,
      );
    }
    return jsonError(error);
  } finally {
    // Do not retain signed image URLs after success or failure.
    imageUrls = [];
  }
}
