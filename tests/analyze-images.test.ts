import { describe, expect, it } from "vitest";
import sharp from "sharp";
import type { PhotoRecord } from "@/features/photos/types";
import { ValidationError } from "@/lib/errors";
import {
  MAX_ANALYSIS_TOTAL_DATA_URL_CHARS,
  MAX_ANALYZE_REQUEST_BYTES,
  loadAnalysisImages,
} from "@/server/ai/analyze-images";

const ITEM_ID = "item-analyze-1";
const USER_ID = "preview-user";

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

function realisticNoiseJpeg(
  width: number,
  height: number,
  quality = 90,
): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3);
  let seed = 0x12345678;
  for (let index = 0; index < pixels.length; index += 1) {
    seed = (1664525 * seed + 1013904223) >>> 0;
    pixels[index] = seed >>> 24;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality })
    .toBuffer();
}

function tinyJpeg(width = 32, height = 32): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 10, g: 20, b: 30 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe("server-side AI analysis image loading", () => {
  it("keeps request/thumbnail budgets well below the 4.5 MB platform limit", () => {
    expect(MAX_ANALYZE_REQUEST_BYTES).toBeLessThan(100 * 1024);
    expect(MAX_ANALYSIS_TOTAL_DATA_URL_CHARS).toBeLessThanOrEqual(3_000_000);
  });

  it("loads realistic multi-megabyte JPEGs by id and sends only small bounded thumbnails", async () => {
    const bigJpeg = await realisticNoiseJpeg(1800, 1350, 90);
    expect(bigJpeg.length).toBeGreaterThan(1_000_000);
    expect(bigJpeg.length * 4).toBeGreaterThan(4_500_000);

    const entries = Array.from({ length: 4 }, (_, index) => {
      const id = `photo-${index + 1}`;
      const photo = photoRecord({
        id,
        fileName: `photo-${index + 1}.jpg`,
        sortOrder: index,
      });
      return { photo, blob: new Blob([new Uint8Array(bigJpeg)], { type: "image/jpeg" }) };
    });

    const images = await loadAnalysisImages(
      fakePhotoRepo(entries),
      USER_ID,
      ITEM_ID,
      entries.map((entry) => entry.photo.id),
    );
    expect(images).toHaveLength(4);
    const totalDataUrlChars = images.reduce(
      (sum, image) => sum + image.dataUrl.length,
      0,
    );
    expect(totalDataUrlChars).toBeLessThanOrEqual(MAX_ANALYSIS_TOTAL_DATA_URL_CHARS);
    for (const image of images) {
      expect(image.mimeType).toBe("image/jpeg");
      expect(image.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
      const bytes = Buffer.from(image.dataUrl.split(",")[1]!, "base64");
      const meta = await sharp(bytes).metadata();
      expect(meta.format).toBe("jpeg");
      expect(meta.width).toBeLessThanOrEqual(1024);
      expect(meta.height).toBeLessThanOrEqual(1024);
    }
  });

  it("validates explicit photo ids order and rejects ids outside the item", async () => {
    const small = await tinyJpeg();
    const first = photoRecord({ id: "photo-1", sortOrder: 0 });
    const second = photoRecord({ id: "photo-2", sortOrder: 1 });
    const repo = fakePhotoRepo([
      { photo: first, blob: new Blob([new Uint8Array(small)], { type: "image/jpeg" }) },
      { photo: second, blob: new Blob([new Uint8Array(small)], { type: "image/jpeg" }) },
    ]);
    await expect(
      loadAnalysisImages(repo, USER_ID, ITEM_ID, ["photo-2", "photo-1"]),
    ).resolves.toHaveLength(2);
    await expect(
      loadAnalysisImages(repo, USER_ID, ITEM_ID, ["photo-1", "not-in-item"]),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      loadAnalysisImages(repo, USER_ID, ITEM_ID, ["photo-1"]),
    ).resolves.toHaveLength(1);
  });

  it("returns ValidationError(400) when the item has no photos", async () => {
    const failure = loadAnalysisImages(fakePhotoRepo([]), USER_ID, ITEM_ID, []);
    await expect(failure).rejects.toBeInstanceOf(ValidationError);
    await expect(failure).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 400,
      message: expect.stringContaining("at least one photo"),
    });
  });

  it("rejects spoofed content types, GIF, and AVIF before analysis", async () => {
    const png = await sharp(await tinyJpeg(20, 20))
      .png()
      .toBuffer();
    const gif = await sharp(png).gif().toBuffer();
    const avif = await sharp(png).avif().toBuffer();

    for (const [buffer, label] of [
      [png, "spoofed png"],
      [gif, "gif"],
      [avif, "avif"],
    ] as const) {
      const photo = photoRecord({ id: `photo-${label}` });
      const repo = fakePhotoRepo([
        {
          photo,
          blob: new Blob([new Uint8Array(buffer)], { type: "image/jpeg" }),
        },
      ]);
      await expect(
        loadAnalysisImages(repo, USER_ID, ITEM_ID, [photo.id]),
      ).rejects.toMatchObject({
        code: "UNSUPPORTED_IMAGE",
        status: 415,
      });
    }
  });

  it("prefers seller originals over stock photos and caps fallback selection at 4", async () => {
    const jpeg = await tinyJpeg(12, 12);
    const blob = () => new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" });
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
    const jpeg = await tinyJpeg(12, 12);
    const blob = () => new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" });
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
