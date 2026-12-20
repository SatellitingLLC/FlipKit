import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { InventoryItem } from "@/features/inventory/types";
import type { MarketplacePublication } from "@/features/listings/types";

/** Lease duration for a publish claim; an interrupted request becomes reclaimable after this. */
export const PUBLISH_CLAIM_TTL_MS = 5 * 60 * 1000;

export function hasRecordedLivePublication(
  publication: MarketplacePublication | null | undefined,
): boolean {
  return publication?.mode === "live" && publication.status === "published";
}

export function createPublishClaim(
  now: Date = new Date(),
  ttlMs: number = PUBLISH_CLAIM_TTL_MS,
): MarketplacePublication {
  const claimedAt = now.toISOString();
  return {
    marketplace: "ebay",
    mode: "live",
    status: "publishing",
    externalId: null,
    listingUrl: null,
    publishedAt: claimedAt,
    message: "Publishing in progress. Please wait before trying again.",
    error: null,
    publishClaim: {
      id: randomUUID(),
      claimedAt,
      expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
    },
  };
}

export function isActivePublishClaim(
  publication: MarketplacePublication | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!publication || publication.status !== "publishing") return false;
  const expiresAt = publication.publishClaim?.expiresAt;
  if (!expiresAt) return false;
  const expiresMs = Date.parse(expiresAt);
  return Number.isFinite(expiresMs) && expiresMs > now.getTime();
}

/**
 * Atomically claims an item for publishing using a compare-and-swap update on the
 * JSONB `publication` column (no schema migration required). Only one concurrent
 * caller can transition the row from its observed state to the claim.
 */
export async function claimItemForPublish(
  supabase: SupabaseClient,
  userId: string,
  item: InventoryItem,
  claim: MarketplacePublication,
  now: Date = new Date(),
): Promise<boolean> {
  const update = () =>
    supabase
      .from("items")
      .update({ publication: claim, updated_at: now.toISOString() })
      .eq("id", item.id)
      .eq("user_id", userId);
  const query =
    item.publication === null || item.publication === undefined
      ? update().is("publication", null)
      : update().eq("publication", item.publication);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) {
    throw new Error(error.message || "Could not claim this item for publishing.");
  }
  return data !== null && data !== undefined;
}

/** Best-effort release that only clears our own claim and restores the prior publication. */
export async function releasePublishClaim(
  supabase: SupabaseClient,
  userId: string,
  itemId: string,
  claim: MarketplacePublication,
  previousPublication: MarketplacePublication | null,
): Promise<void> {
  try {
    const { error } = await supabase
      .from("items")
      .update({
        publication: previousPublication,
        updated_at: new Date().toISOString(),
      })
      .eq("id", itemId)
      .eq("user_id", userId)
      .eq("publication", claim);
    if (error) {
      // The claim also has a lease, so a failed release cannot lock the item forever.
    }
  } catch {
    // Best effort; the lease expiry still allows recovery.
  }
}
