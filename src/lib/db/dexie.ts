import Dexie, { type EntityTable } from "dexie";
import type { InventoryItem } from "@/features/inventory/types";
import type { PhotoRecord } from "@/features/photos/types";
import type { AppSettings } from "@/features/settings/types";

export type PhotoBlobRow = {
  id: string;
  blob: Blob;
};

export type SettingsRow = {
  userId: string;
  settings: AppSettings;
};

export class FlipKitDexie extends Dexie {
  items!: EntityTable<InventoryItem, "id">;
  photos!: EntityTable<PhotoRecord, "id">;
  photoBlobs!: EntityTable<PhotoBlobRow, "id">;
  settings!: EntityTable<SettingsRow, "userId">;

  constructor(name = "flipkit-local") {
    super(name);
    this.version(1).stores({
      items: "id, userId, status, updatedAt, createdAt, title",
      photos: "id, itemId, userId, parentId, role, createdAt",
      photoBlobs: "id",
      settings: "userId",
    });
  }
}

let defaultDatabase: FlipKitDexie | null = null;

/** Lazily creates the browser database so server rendering never opens IndexedDB. */
export function getLocalDatabase(): FlipKitDexie {
  if (typeof window === "undefined") {
    throw new Error("Local IndexedDB is only available in the browser.");
  }
  if (!defaultDatabase) {
    defaultDatabase = new FlipKitDexie("flipkit-local");
  }
  return defaultDatabase;
}

export function createLocalDatabase(name: string): FlipKitDexie {
  return new FlipKitDexie(name);
}
