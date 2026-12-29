import type { SupabaseClient } from "@supabase/supabase-js";
import { withEbayReconnectMarking } from "@/app/api/ebay/_seller-route";
import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";
import { SupabasePhotoRepository } from "@/features/photos/supabase-repository";
import { groupPhotoSlots } from "@/features/photos/types";
import type { MarketplacePublication } from "@/features/listings/types";
import { publishRequestSchema } from "@/lib/schemas";
import { AppError, NotFoundError, ProviderRequestError } from "@/lib/errors";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";
import {
  claimItemForPublish,
  createPublishClaim,
  hasRecordedLivePublication,
  isActivePublishClaim,
  releasePublishClaim,
} from "@/server/ebay/publish-claim";
import { resolveMarketplaceAdapterForUser } from "@/server/providers";
import { requireServerUser } from "@/lib/supabase/server";

const PHOTO_BUCKET = "item-photos";
/** Short-lived signed URLs give eBay only a brief fetch window for image download. */
export const SIGNED_URL_TTL_SECONDS = 15 * 60;

function publishInProgressError(): AppError {
  return new AppError(
    "A publish attempt is already in progress for this item. Wait for it to finish, then refresh and try again.",
    { code: "EBAY_PUBLISH_IN_PROGRESS", status: 409 },
  );
}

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
    // Live eBay publishing uses the signed-in user's connected seller account
    // (or the legacy allowlisted fallback) and fails closed when unavailable.
    const adapter = await resolveMarketplaceAdapterForUser(supabase, user);
    const body = await parseJsonBody(request, publishRequestSchema);

    const inventory = new SupabaseInventoryRepository(supabase);
    const item = await inventory.get(user.id, body.itemId);
    if (!item) throw new NotFoundError("Inventory item not found.");

    if (hasRecordedLivePublication(item.publication)) {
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
      throw publishInProgressError();
    }
    const nextClaim = createPublishClaim(now);
    const claimed = await claimItemForPublish(supabase, user.id, item, nextClaim, now);
    if (!claimed) {
      throw publishInProgressError();
    }
    claim = nextClaim;
    claimUserId = user.id;
    claimItemId = item.id;
    previousPublication = item.publication ?? null;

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

    const publication = await withEbayReconnectMarking(server, () =>
      adapter.publish({
        item: { ...item, listing: body.listing },
        listing: body.listing,
        imageUrls,
      }),
    );
    // Drop the short-lived signed URLs immediately once the adapter has finished.
    imageUrls = [];

    // The route is the sole persistence owner: persist authoritative publication and
    // listed state on the server before responding.
    const lockedStatus = item.status === "sold" || item.status === "archived";
    const nextStatus = lockedStatus ? item.status : "listed";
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
