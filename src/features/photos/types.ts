export const photoRoles = ["original", "enhanced"] as const;
export type PhotoRole = (typeof photoRoles)[number];

export type PhotoRecord = {
  id: string;
  itemId: string;
  userId: string;
  /** Original captures have no parent. Enhanced copies reference their original photo id. */
  parentId: string | null;
  role: PhotoRole;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sortOrder: number;
  createdAt: string;
  /** Storage object path for the connected adapter. */
  storagePath: string | null;
  /** Temporary signed URL for the connected adapter (not persisted). */
  url?: string | null;
};

export type SavePhotoRecord = Omit<PhotoRecord, "id" | "createdAt" | "url" | "userId"> & {
  id?: string;
  createdAt?: string;
};

export interface PhotoRepository {
  readonly kind: "supabase";
  listByItem(userId: string, itemId: string): Promise<PhotoRecord[]>;
  /** Downloads and returns the stored blob from Supabase Storage if needed. */
  getBlob(photo: PhotoRecord): Promise<Blob | null>;
  save(userId: string, photo: SavePhotoRecord, blob: Blob): Promise<PhotoRecord>;
  /** Metadata-only sort order update (e.g. making a photo the cover) without re-uploading bytes. */
  updateSortOrder(
    userId: string,
    photoId: string,
    sortOrder: number,
  ): Promise<PhotoRecord | null>;
  delete(userId: string, photoId: string): Promise<void>;
  deleteByItem(userId: string, itemId: string): Promise<void>;
}

export type GallerySlot = {
  original: PhotoRecord;
  enhanced: PhotoRecord | null;
  display: PhotoRecord;
};

export function groupPhotoSlots(photos: PhotoRecord[]): GallerySlot[] {
  const originals = photos
    .filter((p) => p.role === "original")
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
  const enhancedByParent = new Map<string, PhotoRecord>();
  for (const photo of photos) {
    if (photo.role === "enhanced" && photo.parentId) {
      enhancedByParent.set(photo.parentId, photo);
    }
  }
  return originals.map((original) => {
    const enhanced = enhancedByParent.get(original.id) ?? null;
    return { original, enhanced, display: enhanced ?? original };
  });
}
