import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";
import { SupabasePhotoRepository } from "@/features/photos/supabase-repository";
import { groupPhotoSlots } from "@/features/photos/types";
import { publishRequestSchema } from "@/lib/schemas";
import { NotFoundError, ProviderRequestError } from "@/lib/errors";
import { jsonError, jsonOk, parseJsonBody } from "@/server/http";
import { assertAuthorizedEbaySeller } from "@/server/ebay/authorization";
import { resolveMarketplaceAdapter } from "@/server/providers";
import { requireServerUser } from "@/lib/supabase/server";

const PHOTO_BUCKET = "item-photos";
const SIGNED_URL_TTL_SECONDS = 60 * 60 * 24 * 7;

export async function POST(request: Request) {
  try {
    // Live publishing is a connected-mode operation and always requires a server-verified user.
    const { supabase, user } = await requireServerUser();
    // The eBay seller token is deployment-wide; only its explicitly allowed owner(s) may use it.
    assertAuthorizedEbaySeller(user);
    const body = await parseJsonBody(request, publishRequestSchema);

    const inventory = new SupabaseInventoryRepository(supabase);
    const item = await inventory.get(user.id, body.itemId);
    if (!item) throw new NotFoundError("Inventory item not found.");

    const photosRepo = new SupabasePhotoRepository(supabase, PHOTO_BUCKET);
    const photos = await photosRepo.listByItem(user.id, item.id);
    const slots = groupPhotoSlots(photos).slice(0, 24);
    const paths = slots
      .map((slot) => slot.display.storagePath)
      .filter((path): path is string => Boolean(path));

    let imageUrls: string[] = [];
    if (paths.length > 0) {
      const { data, error } = await supabase.storage
        .from(PHOTO_BUCKET)
        .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);
      if (error) {
        throw new ProviderRequestError(
          `Could not prepare marketplace photo URLs: ${error.message}`,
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

    const adapter = resolveMarketplaceAdapter();
    const publication = await adapter.publish({
      item: { ...item, listing: body.listing },
      listing: body.listing,
      imageUrls,
    });

    // Persist the publication on the server before responding so a lost browser
    // response cannot leave the item looking unpublished after eBay succeeds.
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
    return jsonOk({ publication, item: updated });
  } catch (error) {
    return jsonError(error);
  }
}
