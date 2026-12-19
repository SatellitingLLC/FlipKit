import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { AppError } from "@/lib/errors";
import { enhanceImage, MAX_ENHANCE_INPUT_BYTES } from "@/server/images/enhance";

describe("Sharp image enhancement service", () => {
  it("keeps the input cap below Vercel's ~4.5 MB serverless payload limit", () => {
    expect(MAX_ENHANCE_INPUT_BYTES).toBeLessThan(4.5 * 1024 * 1024);
    expect(MAX_ENHANCE_INPUT_BYTES).toBe(4 * 1024 * 1024);
  });
  it("returns real JPEG bytes, preserves small dimensions, and flattens transparency", async () => {
    const input = await sharp({
      create: {
        width: 320,
        height: 240,
        channels: 4,
        background: { r: 120, g: 90, b: 70, alpha: 0.5 },
      },
    })
      .png()
      .toBuffer();

    const result = await enhanceImage(input, "image/png");
    expect(result.width).toBe(320);
    expect(result.height).toBe(240);
    expect(result.inputFormat).toBe("png");
    expect(result.sizeBytes).toBe(result.data.length);
    // JPEG SOI marker.
    expect(result.data[0]).toBe(0xff);
    expect(result.data[1]).toBe(0xd8);

    const meta = await sharp(result.data).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(320);
    expect(meta.height).toBe(240);
    expect(meta.channels).toBe(3);
  });

  it("resizes large images to fit within 2000px without changing aspect ratio", async () => {
    const input = await sharp({
      create: {
        width: 3000,
        height: 1000,
        channels: 3,
        background: { r: 180, g: 140, b: 100 },
      },
    })
      .jpeg()
      .toBuffer();
    const result = await enhanceImage(input, "image/jpeg");
    expect(result.width).toBe(2000);
    expect(result.height).toBeGreaterThanOrEqual(666);
    expect(result.height).toBeLessThanOrEqual(668);
    expect(result.width / result.height).toBeCloseTo(3, 1);
  });

  it("rejects unsupported MIME types, empty files, and corrupt images", async () => {
    await expect(enhanceImage(Buffer.from("GIF89a"), "image/gif")).rejects.toMatchObject({
      code: "UNSUPPORTED_IMAGE",
      status: 415,
    });
    await expect(enhanceImage(Buffer.alloc(0), "image/jpeg")).rejects.toMatchObject({
      code: "EMPTY_IMAGE",
      status: 400,
    });
    await expect(
      enhanceImage(Buffer.from("not-an-image"), "image/jpeg"),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      enhanceImage(Buffer.from("not-an-image"), "image/jpeg"),
    ).rejects.toMatchObject({
      code: "IMAGE_PROCESSING_FAILED",
      status: 422,
    });
  });
});
