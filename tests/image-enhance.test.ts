import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { AppError } from "@/lib/errors";
import {
  ENHANCE_INPUT_TOO_LARGE_MESSAGE,
  MAX_ENHANCE_INPUT_BYTES,
  enhanceImage,
  validateImageFormat,
} from "@/server/images/enhance";

describe("Sharp image enhancement service", () => {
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

  it("rejects spoofed content types plus GIF and AVIF from real metadata before decoding", async () => {
    const png = await sharp({
      create: {
        width: 24,
        height: 24,
        channels: 3,
        background: { r: 20, g: 30, b: 40 },
      },
    })
      .png()
      .toBuffer();
    const gif = await sharp(png).gif().toBuffer();
    const avif = await sharp(png).avif().toBuffer();

    await expect(enhanceImage(png, "image/jpeg")).rejects.toMatchObject({
      code: "UNSUPPORTED_IMAGE",
      status: 415,
    });
    await expect(enhanceImage(gif, "image/jpeg")).rejects.toMatchObject({
      code: "UNSUPPORTED_IMAGE",
      status: 415,
    });
    await expect(enhanceImage(avif, "image/jpeg")).rejects.toMatchObject({
      code: "UNSUPPORTED_IMAGE",
      status: 415,
    });
    await expect(validateImageFormat(png, "image/jpeg")).rejects.toMatchObject({
      code: "UNSUPPORTED_IMAGE",
      status: 415,
    });
    await expect(validateImageFormat(png, "image/png")).resolves.toBe("png");
  });

  it("enforces the 3.5 MB enhancement input cap with a clear 413 message", async () => {
    expect(MAX_ENHANCE_INPUT_BYTES).toBeLessThan(4_000_000);
    const oversized = Buffer.alloc(MAX_ENHANCE_INPUT_BYTES + 1);
    await expect(enhanceImage(oversized, "image/jpeg")).rejects.toMatchObject({
      code: "IMAGE_TOO_LARGE",
      status: 413,
      message: ENHANCE_INPUT_TOO_LARGE_MESSAGE,
    });
    expect(ENHANCE_INPUT_TOO_LARGE_MESSAGE).toContain("3.5 MB");
    expect(ENHANCE_INPUT_TOO_LARGE_MESSAGE).not.toContain("15 MB");
  });
});
