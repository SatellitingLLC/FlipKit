import type { FlipKitDexie } from "@/lib/db/dexie";
import { newId } from "@/lib/ids";
import type { PhotoRecord, PhotoRepository, SavePhotoRecord } from "./types";

export class LocalPhotoRepository implements PhotoRepository {
  readonly kind = "indexeddb" as const;

  constructor(private readonly db: FlipKitDexie) {}

  async listByItem(userId: string, itemId: string): Promise<PhotoRecord[]> {
    const photos = await this.db.photos.where("itemId").equals(itemId).toArray();
    return photos
      .filter((photo) => photo.userId === userId)
      .sort(
        (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
      );
  }

  async getBlob(photo: PhotoRecord): Promise<Blob | null> {
    const row = await this.db.photoBlobs.get(photo.id);
    return row?.blob ?? null;
  }

  async save(userId: string, photo: SavePhotoRecord, blob: Blob): Promise<PhotoRecord> {
    const id = photo.id ?? newId();
    const createdAt = photo.createdAt ?? new Date().toISOString();
    const record: PhotoRecord = {
      id,
      itemId: photo.itemId,
      userId,
      parentId: photo.parentId ?? null,
      role: photo.role,
      fileName: photo.fileName,
      mimeType: photo.mimeType,
      width: photo.width,
      height: photo.height,
      sizeBytes: blob.size || photo.sizeBytes,
      sortOrder: photo.sortOrder,
      createdAt,
      storagePath: null,
    };
    await this.db.transaction("rw", this.db.photos, this.db.photoBlobs, async () => {
      await this.db.photos.put(record);
      await this.db.photoBlobs.put({ id, blob });
    });
    return record;
  }

  async delete(userId: string, photoId: string): Promise<void> {
    const photo = await this.db.photos.get(photoId);
    if (!photo || photo.userId !== userId) return;
    await this.db.transaction("rw", this.db.photos, this.db.photoBlobs, async () => {
      if (photo.role === "original") {
        const children = await this.db.photos.where("parentId").equals(photoId).toArray();
        const childIds = children
          .filter((child) => child.userId === userId)
          .map((child) => child.id);
        await this.db.photoBlobs.bulkDelete(childIds);
        await this.db.photos.bulkDelete(childIds);
      }
      await this.db.photoBlobs.delete(photoId);
      await this.db.photos.delete(photoId);
    });
  }

  async deleteByItem(userId: string, itemId: string): Promise<void> {
    await this.db.transaction("rw", this.db.photos, this.db.photoBlobs, async () => {
      const photos = (
        await this.db.photos.where("itemId").equals(itemId).toArray()
      ).filter((photo) => photo.userId === userId);
      const ids = photos.map((photo) => photo.id);
      await this.db.photoBlobs.bulkDelete(ids);
      await this.db.photos.bulkDelete(ids);
    });
  }
}
