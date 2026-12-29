import "server-only";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";
import { SupabasePhotoRepository } from "@/features/photos/supabase-repository";
import type { PhotoRecord } from "@/features/photos/types";
import { SupabaseSettingsRepository } from "@/features/settings/supabase-repository";
import type { AppSettings } from "@/features/settings/types";
import type { InventoryItem } from "@/features/inventory/types";
import type { EbayConnectionSummary } from "@/features/ebay/connection-types";
import { AppError } from "@/lib/errors";
import {
  getEbayConnection,
  toEbayConnectionSummary,
} from "@/server/ebay/connection-store";

export const ACCOUNT_PHOTO_BUCKET = "item-photos";
const REMOVE_BATCH_SIZE = 100;
const PHOTO_SIGNED_URL_TTL_SECONDS = 3600;

function accountError(
  message: string,
  code: string,
  cause?: unknown,
  status = 502,
): AppError {
  return new AppError(message, { code, status, cause });
}

function folderOf(path: string): { folder: string; name: string } {
  const slash = path.lastIndexOf("/");
  return {
    folder: slash >= 0 ? path.slice(0, slash) : "",
    name: slash >= 0 ? path.slice(slash + 1) : path,
  };
}

/**
 * Removes Storage objects in bounded batches and verifies each path is gone.
 * Must be completed before deleting photo/item rows to avoid orphaned blobs.
 */
export async function removeStorageObjectsVerified(
  supabase: SupabaseClient,
  paths: string[],
  bucket = ACCOUNT_PHOTO_BUCKET,
): Promise<number> {
  const uniquePaths = [...new Set(paths.filter(Boolean))];
  if (uniquePaths.length === 0) return 0;
  const storage = supabase.storage.from(bucket);
  for (let index = 0; index < uniquePaths.length; index += REMOVE_BATCH_SIZE) {
    const batch = uniquePaths.slice(index, index + REMOVE_BATCH_SIZE);
    const { error } = await storage.remove(batch);
    if (error) {
      throw accountError(
        "Photo storage cleanup failed. No database records were deleted.",
        "ACCOUNT_STORAGE_CLEANUP_FAILED",
        error,
      );
    }
  }

  // Verify removal per folder; any remaining target object means cleanup is incomplete.
  const byFolder = new Map<string, Set<string>>();
  for (const path of uniquePaths) {
    const { folder, name } = folderOf(path);
    const names = byFolder.get(folder) ?? new Set<string>();
    names.add(name);
    byFolder.set(folder, names);
  }
  for (const [folder, targetNames] of byFolder) {
    const { data, error } = await storage.list(folder, { limit: 1000 });
    if (error) {
      throw accountError(
        "Photo storage cleanup could not be verified. No database records were deleted.",
        "ACCOUNT_STORAGE_VERIFY_FAILED",
        error,
      );
    }
    const remaining = (data ?? []).some((entry) => targetNames.has(entry.name));
    if (remaining) {
      throw accountError(
        "Photo storage cleanup could not be verified. No database records were deleted.",
        "ACCOUNT_STORAGE_VERIFY_FAILED",
      );
    }
  }
  return uniquePaths.length;
}

export type AccountExport = {
  formatVersion: 1;
  exportedAt: string;
  user: { id: string; email: string | null };
  settings: AppSettings;
  items: InventoryItem[];
  photos: Array<PhotoRecord & { signedUrlExpiresInSeconds: number }>;
  /** Client-safe connection metadata only; never includes tokens or ciphertext. */
  ebayConnections: EbayConnectionSummary[];
};

/** Exports only the authenticated user's own data with short-lived signed photo links. */
export async function exportAccountData(
  supabase: SupabaseClient,
  user: Pick<User, "id" | "email">,
): Promise<AccountExport> {
  const inventory = new SupabaseInventoryRepository(supabase);
  const photosRepo = new SupabasePhotoRepository(supabase);
  const settingsRepo = new SupabaseSettingsRepository(supabase);

  const [settings, items, sandboxConnection, productionConnection] = await Promise.all([
    settingsRepo.get(user.id),
    inventory.list(user.id),
    getEbayConnection(supabase, user.id, "sandbox"),
    getEbayConnection(supabase, user.id, "production"),
  ]);
  const photos: AccountExport["photos"] = [];
  for (const item of items) {
    const itemPhotos = await photosRepo.listByItem(user.id, item.id);
    for (const photo of itemPhotos) {
      photos.push({
        ...photo,
        signedUrlExpiresInSeconds: PHOTO_SIGNED_URL_TTL_SECONDS,
      });
    }
  }
  const ebayConnections: EbayConnectionSummary[] = [
    sandboxConnection,
    productionConnection,
  ].flatMap((record) => (record ? [toEbayConnectionSummary(record)] : []));
  return {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    user: { id: user.id, email: user.email ?? null },
    settings,
    items,
    photos,
    ebayConnections,
  };
}

class RowStepError extends Error {
  constructor(
    readonly step: string,
    readonly causeError: unknown,
  ) {
    super(step);
  }
}

async function deleteOwnRows(
  supabase: SupabaseClient,
  table: "photos" | "items" | "app_settings" | "ebay_connections",
  userId: string,
): Promise<void> {
  const { error } = await supabase.from(table).delete().eq("user_id", userId);
  if (error) {
    throw new RowStepError(table, error);
  }
}

export type AccountErasureResult = {
  storageObjectsRemoved: number;
  rowsDeleted: {
    photos: true;
    items: true;
    settings: true;
    ebayConnections: true;
  };
  authUserDeleted: true;
};

/**
 * Full account erasure:
 * 1) enumerate and delete all Storage blobs + verify removal (abort on failure),
 * 2) delete photos, items, settings, and eBay connection rows for the authenticated user,
 * 3) delete the Supabase Auth user using the server-only service-role admin client.
 */
export async function eraseAccountData(args: {
  supabase: SupabaseClient;
  admin: SupabaseClient;
  user: Pick<User, "id">;
}): Promise<AccountErasureResult> {
  const { supabase, admin, user } = args;

  const { data: photoRows, error: listError } = await supabase
    .from("photos")
    .select("storage_path")
    .eq("user_id", user.id);
  if (listError) {
    throw accountError(
      "Could not enumerate account photos before deletion. No data was deleted.",
      "ACCOUNT_STORAGE_ENUMERATION_FAILED",
      listError,
    );
  }
  const paths = ((photoRows ?? []) as Array<{ storage_path?: unknown }>)
    .map((row) => row.storage_path)
    .filter((path): path is string => typeof path === "string" && path.length > 0);

  const storageObjectsRemoved = await removeStorageObjectsVerified(supabase, paths);

  try {
    await deleteOwnRows(supabase, "photos", user.id);
    await deleteOwnRows(supabase, "items", user.id);
    await deleteOwnRows(supabase, "app_settings", user.id);
    await deleteOwnRows(supabase, "ebay_connections", user.id);
  } catch (error) {
    const step = error instanceof RowStepError ? error.causeError : error;
    throw accountError(
      "Photo files were removed, but account database records could not be fully deleted. Contact support before retrying.",
      "ACCOUNT_ROWS_DELETE_FAILED",
      step,
    );
  }

  const { error: authDeleteError } = await admin.auth.admin.deleteUser(user.id);
  if (authDeleteError) {
    throw accountError(
      "Your data was removed, but the sign-in account could not be deleted. Contact support.",
      "ACCOUNT_AUTH_DELETE_FAILED",
      authDeleteError,
    );
  }

  return {
    storageObjectsRemoved,
    rowsDeleted: {
      photos: true,
      items: true,
      settings: true,
      ebayConnections: true,
    },
    authUserDeleted: true,
  };
}
