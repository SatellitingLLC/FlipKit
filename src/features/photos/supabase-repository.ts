import type { SupabaseClient } from "@supabase/supabase-js";
import { newId } from "@/lib/ids";
import type { PhotoRecord, PhotoRepository, SavePhotoRecord } from "./types";

type PhotoRow = {
  id: string;
  item_id: string;
  user_id: string;
  parent_id: string | null;
  role: string;
  file_name: string;
  mime_type: string;
  width: number;
  height: number;
  size_bytes: number;
  sort_order: number;
  storage_path: string;
  created_at: string;
};

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function mapRow(row: PhotoRow, url: string | null): PhotoRecord {
  return {
    id: row.id,
    itemId: row.item_id,
    userId: row.user_id,
    parentId: row.parent_id,
    role: row.role === "enhanced" ? "enhanced" : "original",
    fileName: row.file_name,
    mimeType: row.mime_type,
    width: row.width,
    height: row.height,
    sizeBytes: row.size_bytes,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    storagePath: row.storage_path,
    url,
  };
}

function throwIfError(error: { message?: string } | null, fallback: string): void {
  if (error) throw new Error(error.message || fallback);
}

/**
 * Supabase Storage + Postgres photo adapter. Blobs live in the private `item-photos`
 * bucket under `{userId}/{itemId}/{photoId}.{ext}`; metadata lives in `public.photos`.
 * Display URLs are short-lived signed URLs generated on read.
 */
export class SupabasePhotoRepository implements PhotoRepository {
  readonly kind = "supabase" as const;

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly bucket = "item-photos",
  ) {}

  private async signPaths(paths: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (paths.length === 0) return map;
    const { data, error } = await this.supabase.storage
      .from(this.bucket)
      .createSignedUrls(paths, 3600);
    if (error) return map;
    for (const entry of data ?? []) {
      if (entry.path && entry.signedUrl) map.set(entry.path, entry.signedUrl);
    }
    return map;
  }

  private async signedUrlFor(path: string): Promise<string | null> {
    const { data, error } = await this.supabase.storage
      .from(this.bucket)
      .createSignedUrl(path, 3600);
    if (error) return null;
    return data?.signedUrl ?? null;
  }

  /** Returns true/false when the bucket listing succeeds, or null when existence cannot be verified. */
  private async objectExists(path: string): Promise<boolean | null> {
    const slash = path.lastIndexOf("/");
    const folder = slash >= 0 ? path.slice(0, slash) : "";
    const name = slash >= 0 ? path.slice(slash + 1) : path;
    try {
      const { data, error } = await this.supabase.storage
        .from(this.bucket)
        .list(folder, { search: name, limit: 20 });
      if (error) return null;
      return (data ?? []).some((entry) => entry.name === name);
    } catch {
      return null;
    }
  }

  private async fetchBlobFromUrl(url: string | null | undefined): Promise<Blob | null> {
    if (!url) return null;
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) return null;
      return await response.blob();
    } catch {
      return null;
    }
  }

  async listByItem(userId: string, itemId: string): Promise<PhotoRecord[]> {
    const { data, error } = await this.supabase
      .from("photos")
      .select("*")
      .eq("user_id", userId)
      .eq("item_id", itemId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    throwIfError(error, "Could not load photos.");
    const rows = (data ?? []) as PhotoRow[];
    const urls = await this.signPaths(rows.map((row) => row.storage_path));
    return rows.map((row) => mapRow(row, urls.get(row.storage_path) ?? null));
  }

  async getBlob(photo: PhotoRecord): Promise<Blob | null> {
    if (!photo.storagePath) return null;
    // Signed display URLs expire; retry with a fresh signature when the stored one fails.
    const fromRecord = await this.fetchBlobFromUrl(photo.url);
    if (fromRecord) return fromRecord;
    const freshUrl = await this.signedUrlFor(photo.storagePath);
    if (!freshUrl || freshUrl === photo.url) return null;
    return this.fetchBlobFromUrl(freshUrl);
  }

  async save(userId: string, photo: SavePhotoRecord, blob: Blob): Promise<PhotoRecord> {
    const id = photo.id ?? newId();
    const ext = EXTENSIONS[photo.mimeType] ?? "jpg";
    // Never persist user-supplied original filenames; use an opaque id-based name.
    const opaqueFileName = `${id}.${ext}`;
    const storagePath = `${userId}/${photo.itemId}/${opaqueFileName}`;
    const existedBefore = await this.objectExists(storagePath);
    const { error: uploadError } = await this.supabase.storage
      .from(this.bucket)
      .upload(storagePath, blob, {
        contentType: photo.mimeType,
        upsert: true,
        cacheControl: "3600",
      });
    if (uploadError)
      throw new Error(uploadError.message || "Could not upload the photo.");

    const row: PhotoRow = {
      id,
      item_id: photo.itemId,
      user_id: userId,
      parent_id: photo.parentId ?? null,
      role: photo.role,
      file_name: opaqueFileName,
      mime_type: photo.mimeType,
      width: photo.width,
      height: photo.height,
      size_bytes: blob.size || photo.sizeBytes,
      sort_order: photo.sortOrder,
      storage_path: storagePath,
      created_at: photo.createdAt ?? new Date().toISOString(),
    };
    const { data, error } = await this.supabase
      .from("photos")
      .upsert(row)
      .select("*")
      .single();
    if (error) {
      // Only remove objects created by this attempt. If this save overwrote an existing
      // object (cover changes / re-enhance reuse ids) keep it so existing metadata stays valid.
      if (existedBefore === false) {
        try {
          await this.supabase.storage.from(this.bucket).remove([storagePath]);
        } catch {
          // Best-effort cleanup of an orphaned new object.
        }
      }
      throw new Error(error.message || "Could not save photo metadata.");
    }
    const url = await this.signedUrlFor(storagePath);
    return mapRow(data as PhotoRow, url);
  }

  async updateSortOrder(
    userId: string,
    photoId: string,
    sortOrder: number,
  ): Promise<PhotoRecord | null> {
    const { data, error } = await this.supabase
      .from("photos")
      .update({ sort_order: sortOrder })
      .eq("id", photoId)
      .eq("user_id", userId)
      .select("*")
      .maybeSingle();
    throwIfError(error, "Could not update the photo order.");
    return data ? mapRow(data as PhotoRow, null) : null;
  }

  async delete(userId: string, photoId: string): Promise<void> {
    const { data: photo, error: fetchError } = await this.supabase
      .from("photos")
      .select("*")
      .eq("id", photoId)
      .eq("user_id", userId)
      .maybeSingle();
    throwIfError(fetchError, "Could not load the photo.");
    if (!photo) return;
    const row = photo as PhotoRow;
    const paths = [row.storage_path];
    if (row.role === "original") {
      const { data: children } = await this.supabase
        .from("photos")
        .select("storage_path")
        .eq("parent_id", photoId)
        .eq("user_id", userId);
      for (const child of (children ?? []) as Array<{ storage_path: string }>) {
        paths.push(child.storage_path);
      }
    }
    const { error: removeError } = await this.supabase.storage
      .from(this.bucket)
      .remove(paths);
    if (removeError)
      throw new Error(removeError.message || "Could not remove photo files.");
    // Deleting the original cascades enhanced metadata via the photos.parent_id FK.
    const { error } = await this.supabase
      .from("photos")
      .delete()
      .eq("id", photoId)
      .eq("user_id", userId);
    throwIfError(error, "Could not delete the photo.");
  }

  async deleteByItem(userId: string, itemId: string): Promise<void> {
    const { data, error } = await this.supabase
      .from("photos")
      .select("storage_path")
      .eq("user_id", userId)
      .eq("item_id", itemId);
    throwIfError(error, "Could not load item photos.");
    const paths = ((data ?? []) as Array<{ storage_path: string }>).map(
      (row) => row.storage_path,
    );
    if (paths.length > 0) {
      const { error: removeError } = await this.supabase.storage
        .from(this.bucket)
        .remove(paths);
      if (removeError)
        throw new Error(removeError.message || "Could not remove photo files.");
    }
    const { error: deleteError } = await this.supabase
      .from("photos")
      .delete()
      .eq("user_id", userId)
      .eq("item_id", itemId);
    throwIfError(deleteError, "Could not delete item photos.");
  }
}
