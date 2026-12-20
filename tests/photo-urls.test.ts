import { describe, expect, it } from "vitest";
import { photoSourceKey } from "@/features/photos/use-photo-urls";
import type { PhotoRecord } from "@/features/photos/types";

const photo: PhotoRecord = {
  id: "photo-1",
  itemId: "item-1",
  userId: "user-1",
  parentId: null,
  role: "original",
  fileName: "photo.jpg",
  mimeType: "image/jpeg",
  width: 1800,
  height: 1200,
  sizeBytes: 1000,
  sortOrder: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  storagePath: "user-1/item-1/photo-1.jpg",
  url: "https://storage.example/signed?token=1",
};

describe("photo URL source caching", () => {
  it("uses the signed URL directly when present", () => {
    expect(photoSourceKey(photo)).toBe("url:https://storage.example/signed?token=1");
  });

  it("switches to a fresh blob source when retrying a failed signed URL", () => {
    expect(photoSourceKey(photo, true)).toBe(
      "blob:user-1/item-1/photo-1.jpg:original:1000:0",
    );
  });

  it("changes cache keys when the blob metadata changes", () => {
    expect(photoSourceKey({ ...photo, url: null })).not.toBe(
      photoSourceKey({ ...photo, url: null, sortOrder: 1 }),
    );
  });
});
