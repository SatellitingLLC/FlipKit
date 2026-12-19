import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { groupPhotoSlots } from "@/features/photos/types";
import { LocalInventoryRepository } from "@/features/inventory/local-repository";
import { LocalPhotoRepository } from "@/features/photos/local-repository";
import { LocalSettingsRepository } from "@/features/settings/local-repository";
import { createLocalDatabase, type FlipKitDexie } from "@/lib/db/dexie";

const DB_NAME = `flipkit-test-${Math.random().toString(36).slice(2)}`;
const USER = "local-owner";
let db: FlipKitDexie;
let inventory: LocalInventoryRepository;
let photos: LocalPhotoRepository;
let settings: LocalSettingsRepository;

beforeEach(() => {
  db = createLocalDatabase(DB_NAME);
  inventory = new LocalInventoryRepository(db);
  photos = new LocalPhotoRepository(db);
  settings = new LocalSettingsRepository(db);
});

afterEach(async () => {
  await db.delete();
});

describe("local repository adapters (Dexie + fake IndexedDB)", () => {
  it("creates, lists, updates, and isolates inventory items", async () => {
    const first = await inventory.create({
      userId: USER,
      title: "Nikon FG-20",
      hint: "Nikon",
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await inventory.create({ userId: USER, title: "Sony headphones" });
    expect(first.id).not.toBe(second.id);
    expect(first.sku).toMatch(/^FK-[A-F0-9]{32}$/);
    expect(second.sku).toMatch(/^FK-[A-F0-9]{32}$/);
    expect(first.sku).not.toBe(second.sku);
    expect(first.status).toBe("draft");
    expect(first.currency).toBe("USD");
    expect(first.createdAt).toBe(first.updatedAt);

    const list = await inventory.list(USER);
    expect(list.map((item) => item.title)).toEqual(["Sony headphones", "Nikon FG-20"]);
    expect(await inventory.list("someone-else")).toEqual([]);
    expect(await inventory.get("someone-else", first.id)).toBeNull();

    const updated = await inventory.update(USER, first.id, {
      title: "Nikon FG-20 + 50mm",
      status: "ready",
    });
    expect(updated.id).toBe(first.id);
    expect(updated.sku).toBe(first.sku);
    expect(updated.createdAt).toBe(first.createdAt);
    expect(updated.updatedAt >= first.updatedAt).toBe(true);
    expect(updated.title).toBe("Nikon FG-20 + 50mm");
    expect(updated.status).toBe("ready");

    await expect(
      inventory.update("someone-else", first.id, { title: "Hijack" }),
    ).rejects.toThrow("not found");
    await inventory.delete("someone-else", first.id);
    expect(await inventory.get(USER, first.id)).not.toBeNull();
  });

  it("persists data across database connections", async () => {
    const item = await inventory.create({
      userId: USER,
      title: "Persistent camera",
      status: "ready",
    });
    db.close();
    db = createLocalDatabase(DB_NAME);
    const reopened = new LocalInventoryRepository(db);
    const loaded = await reopened.get(USER, item.id);
    expect(loaded?.title).toBe("Persistent camera");
  });

  it("stores original and enhanced photo blobs and groups gallery slots", async () => {
    const item = await inventory.create({ userId: USER, title: "With photos" });
    const originalBlob = new Blob(["original-bytes"], { type: "image/jpeg" });
    const original = await photos.save(
      USER,
      {
        itemId: item.id,
        parentId: null,
        role: "original",
        fileName: "cover.jpg",
        mimeType: "image/jpeg",
        width: 1200,
        height: 900,
        sizeBytes: originalBlob.size,
        sortOrder: 0,
        storagePath: null,
      },
      originalBlob,
    );
    const enhancedBlob = new Blob(["enhanced-bytes"], { type: "image/jpeg" });
    const enhanced = await photos.save(
      USER,
      {
        itemId: item.id,
        parentId: original.id,
        role: "enhanced",
        fileName: "cover-enhanced.jpg",
        mimeType: "image/jpeg",
        width: 1000,
        height: 1000,
        sizeBytes: enhancedBlob.size,
        sortOrder: 0,
        storagePath: null,
      },
      enhancedBlob,
    );
    expect(original.userId).toBe(USER);
    expect(original.storagePath).toBeNull();

    const list = await photos.listByItem(USER, item.id);
    expect(list).toHaveLength(2);
    expect(await photos.listByItem("someone-else", item.id)).toEqual([]);

    const slots = groupPhotoSlots(list);
    expect(slots).toHaveLength(1);
    expect(slots[0]?.display.id).toBe(enhanced.id);
    expect(slots[0]?.original.id).toBe(original.id);

    const storedOriginal = await photos.getBlob(original);
    const storedEnhanced = await photos.getBlob(enhanced);
    expect(await storedOriginal?.text()).toBe("original-bytes");
    expect(await storedEnhanced?.text()).toBe("enhanced-bytes");

    // Re-enhancing updates the same record id rather than duplicating the slot.
    const reEnhanced = await photos.save(
      USER,
      {
        id: enhanced.id,
        createdAt: enhanced.createdAt,
        itemId: item.id,
        parentId: original.id,
        role: "enhanced",
        fileName: "cover-enhanced.jpg",
        mimeType: "image/jpeg",
        width: 1000,
        height: 1000,
        sizeBytes: 14,
        sortOrder: 0,
        storagePath: null,
      },
      new Blob(["re-enhanced"], { type: "image/jpeg" }),
    );
    expect(reEnhanced.id).toBe(enhanced.id);
    expect(groupPhotoSlots(await photos.listByItem(USER, item.id))[0]?.enhanced?.id).toBe(
      enhanced.id,
    );
  });

  it("cascades photo deletion and cleans up blobs", async () => {
    const item = await inventory.create({ userId: USER, title: "Delete me" });
    const make = (
      name: string,
      sortOrder: number,
      parentId: string | null = null,
      role: "original" | "enhanced" = "original",
    ) =>
      photos.save(
        USER,
        {
          itemId: item.id,
          parentId,
          role,
          fileName: name,
          mimeType: "image/jpeg",
          width: 100,
          height: 100,
          sizeBytes: 3,
          sortOrder,
          storagePath: null,
        },
        new Blob([name]),
      );
    const a = await make("a.jpg", 0);
    await make("a-enhanced.jpg", 0, a.id, "enhanced");
    const b = await make("b.jpg", 1);

    await photos.delete(USER, a.id);
    const remaining = await photos.listByItem(USER, item.id);
    expect(remaining.map((p) => p.id)).toEqual([b.id]);
    expect(await photos.getBlob(a)).toBeNull();
    expect(await db.photoBlobs.get(`${a.id}-child`)).toBeUndefined();

    await inventory.delete(USER, item.id);
    expect(await inventory.get(USER, item.id)).toBeNull();
    expect(await photos.listByItem(USER, item.id)).toEqual([]);
    expect(await photos.getBlob(b)).toBeNull();
  });

  it("persists settings and restores defaults on reset", async () => {
    const initial = await settings.get(USER);
    expect(initial.handlingTimeDays).toBe(2);
    expect(initial.defaultMarketplace).toBe("ebay");
    expect(initial.updatedAt).toBe("1970-01-01T00:00:00.000Z");

    const updated = await settings.update(USER, {
      displayName: "Jordan",
      storeName: "Northside Finds",
      originZip: "33602",
    });
    expect(updated.displayName).toBe("Jordan");
    expect(updated.updatedAt).not.toBe(initial.updatedAt);
    expect((await settings.get(USER)).storeName).toBe("Northside Finds");

    const reset = await settings.reset(USER);
    expect(reset.displayName).toBe("");
    expect((await settings.get(USER)).originZip).toBe("");
  });

  it("clears all inventory and photos for a user", async () => {
    const item = await inventory.create({ userId: USER, title: "Clear me" });
    await photos.save(
      USER,
      {
        itemId: item.id,
        parentId: null,
        role: "original",
        fileName: "x.jpg",
        mimeType: "image/jpeg",
        width: 10,
        height: 10,
        sizeBytes: 1,
        sortOrder: 0,
        storagePath: null,
      },
      new Blob(["x"]),
    );
    await inventory.create({ userId: "other-user", title: "Keep me" });
    await inventory.clear(USER);
    expect(await inventory.list(USER)).toEqual([]);
    expect(await photos.listByItem(USER, item.id)).toEqual([]);
    expect(await db.photoBlobs.count()).toBe(0);
    expect(await inventory.list("other-user")).toHaveLength(1);
  });
});
