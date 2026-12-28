import { beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { PhotoRecord } from "@/features/photos/types";
import { loadAnalysisImages } from "@/server/ai/analyze-images";

const ITEM_ID = "item-select-1";
const USER_ID = "user-select-1";

let jpegBytes: Buffer;

beforeAll(async () => {
  jpegBytes = await sharp({
    create: {
      width: 12,
      height: 12,
      channels: 3,
      background: { r: 30, g: 60, b: 90 },
    },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
});

function photoRecord(overrides: Partial<PhotoRecord> = {}): PhotoRecord {
  return {
    id: "photo-1",
    itemId: ITEM_ID,
    userId: USER_ID,
    parentId: null,
    role: "original",
    fileName: "photo-1.jpg",
    sortOrder: 0,
    createdAt: "2026-12-18T12:00:00.000Z",
    storagePath: `${USER_ID}/${ITEM_ID}/photo-1.jpg`,
    url: null,
    ...overrides,
  };
}

function fakePhotoRepo(entries: Array<{ photo: PhotoRecord; blob: Blob }>) {
  const byId = new Map(entries.map((entry) => [entry.photo.id, entry]));
  const loadedIds: string[] = [];
  return {
    loadedIds,
    listByItem: async (userId: string, itemId: string) =>
      entries
        .filter((entry) => entry.photo.userId === userId && entry.photo.itemId === itemId)
        .map((entry) => entry.photo),
    getBlob: async (photo: PhotoRecord) => {
      loadedIds.push(photo.id);
      return byId.get(photo.id)?.blob ?? null;
    },
  };
}

function blob() {
  return new Blob([new Uint8Array(jpegBytes)], { type: "image/jpeg" });
}

describe("loadAnalysisImages fallback selection", () => {
  it("prefers seller originals over stock photos and keeps the 4-photo cap", async () => {
    const entries = [
      {
        photo: photoRecord({
          id: "stock-1",
          role: "stock",
          sortOrder: 0,
          fileName: "stock-1.jpg",
        }),
        blob: blob(),
      },
      ...Array.from({ length: 5 }, (_, index) => {
        const id = `orig-${index + 1}`;
        return {
          photo: photoRecord({
            id,
            role: "original",
            sortOrder: index + 1,
            fileName: `${id}.jpg`,
          }),
          blob: blob(),
        };
      }),
    ];
    const repo = fakePhotoRepo(entries);

    const images = await loadAnalysisImages(repo, USER_ID, ITEM_ID);

    expect(images).toHaveLength(4);
    expect(repo.loadedIds).toEqual(["orig-1", "orig-2", "orig-3", "orig-4"]);
  });

  it("uses stock photos only when the item has no seller originals", async () => {
    const entries = [
      photoRecord({
        id: "stock-1",
        role: "stock",
        sortOrder: 0,
        fileName: "stock-1.jpg",
      }),
      photoRecord({
        id: "stock-2",
        role: "stock",
        sortOrder: 1,
        fileName: "stock-2.jpg",
      }),
    ].map((photo) => ({ photo, blob: blob() }));
    const repo = fakePhotoRepo(entries);

    const images = await loadAnalysisImages(repo, USER_ID, ITEM_ID);

    expect(images).toHaveLength(2);
    expect(repo.loadedIds).toEqual(["stock-1", "stock-2"]);
  });
});
