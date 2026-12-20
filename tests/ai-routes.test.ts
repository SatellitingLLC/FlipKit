import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { POST as analyzePOST } from "@/app/api/ai/analyze/route";
import { POST as enhancePOST } from "@/app/api/images/enhance/route";
import { POST as listingsGeneratePOST } from "@/app/api/listings/generate/route";
import { buildDemoAnalysis } from "@/features/analysis/demo-provider";
import type { AnalysisInput } from "@/features/analysis/types";
import {
  buildDemoListing,
  toListingGenerationInput,
} from "@/features/listings/generation";
import type { ListingDraft } from "@/features/listings/types";
import {
  RemoteAiAnalysisProvider,
  RemoteListingProvider,
} from "@/features/providers/remote";
import { ProviderRequestError, ValidationError } from "@/lib/errors";
import { MAX_ANALYZE_REQUEST_BYTES } from "@/server/ai/analyze-images";
import {
  MAX_ENHANCE_INPUT_BYTES,
  MAX_ENHANCE_REQUEST_BYTES,
} from "@/server/images/enhance";
import { buildSampleItem, SAMPLE_ITEM_IDS, type SampleSeed } from "./helpers/sample-item";

const mocks = vi.hoisted(() => ({
  requireServerUser: vi.fn(),
  photoListByItem: vi.fn(),
  photoGetBlob: vi.fn(),
  resolveAiProvider: vi.fn(),
  resolveListingProvider: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  requireServerUser: (...args: unknown[]) => mocks.requireServerUser(...args),
}));

vi.mock("@/features/photos/supabase-repository", () => ({
  SupabasePhotoRepository: class {
    listByItem(...args: unknown[]) {
      return mocks.photoListByItem(...args);
    }
    getBlob(...args: unknown[]) {
      return mocks.photoGetBlob(...args);
    }
  },
}));

vi.mock("@/server/providers", () => ({
  resolveAiProvider: (...args: unknown[]) => mocks.resolveAiProvider(...args),
  resolveListingProvider: (...args: unknown[]) => mocks.resolveListingProvider(...args),
}));

const NOW = new Date("2026-12-18T12:00:00.000Z");
const USER_ID = "preview-user";
const ITEM_ID = SAMPLE_ITEM_IDS.camera;
const cameraSeed: SampleSeed = {
  key: "camera",
  id: SAMPLE_ITEM_IDS.camera,
  slug: "camera",
  hint: "Nikon FG-20 35mm film camera with 50mm lens",
  costBasisCents: 6500,
  status: "ready",
  daysAgo: 1,
};

let jpegBytes: Buffer;
let pngBytes: Buffer;

beforeAll(async () => {
  pngBytes = await sharp({
    create: {
      width: 48,
      height: 48,
      channels: 3,
      background: { r: 40, g: 80, b: 120 },
    },
  })
    .png()
    .toBuffer();
  jpegBytes = await sharp(pngBytes).jpeg({ quality: 80 }).toBuffer();
});

function makeJsonRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/test", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function photoRecord(id: string, sortOrder = 0) {
  return {
    id,
    itemId: ITEM_ID,
    userId: USER_ID,
    parentId: null,
    role: "original" as const,
    fileName: `${id}.jpg`,
    mimeType: "image/jpeg",
    width: 48,
    height: 48,
    sizeBytes: jpegBytes.length,
    sortOrder,
    createdAt: NOW.toISOString(),
    storagePath: `${USER_ID}/${ITEM_ID}/${id}.jpg`,
    url: null,
  };
}

function demoAnalysis() {
  return buildDemoAnalysis({ hint: "Nikon camera", photoCount: 1, images: [] }, NOW);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireServerUser.mockResolvedValue({
    supabase: {
      rpc: vi.fn(async () => ({
        data: [{ allowed: true, retry_after_seconds: 0, remaining: 10 }],
        error: null,
      })),
    },
    user: { id: USER_ID },
  });
  mocks.photoListByItem.mockResolvedValue([]);
  mocks.photoGetBlob.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/ai/analyze (ids-only, bounded payload)", () => {
  beforeEach(() => {
    const analyze = vi.fn(async (_input: AnalysisInput) => demoAnalysis());
    mocks.resolveAiProvider.mockReturnValue({
      id: "opencode",
      label: "OpenCode Console vision analysis",
      demo: false,
      analyze,
    });
  });

  it("accepts item/photo ids, loads private photos server-side, and returns analysis", async () => {
    const photos = [photoRecord("photo-1", 0), photoRecord("photo-2", 1)];
    mocks.photoListByItem.mockResolvedValue(photos);
    mocks.photoGetBlob.mockImplementation(
      async () => new Blob([new Uint8Array(jpegBytes)], { type: "image/jpeg" }),
    );
    const requestBody = {
      itemId: ITEM_ID,
      photoIds: ["photo-2", "photo-1"],
      hint: "Nikon camera",
      photoCount: 2,
    };
    expect(JSON.stringify(requestBody).length).toBeLessThan(MAX_ANALYZE_REQUEST_BYTES);

    const response = await analyzePOST(makeJsonRequest(requestBody));
    expect(response.status).toBe(200);
    expect(mocks.photoListByItem).toHaveBeenCalledWith(USER_ID, ITEM_ID);
    const provider = mocks.resolveAiProvider.mock.results[0]!.value as {
      analyze: ReturnType<typeof vi.fn>;
    };
    expect(provider.analyze).toHaveBeenCalledTimes(1);
    const input = provider.analyze.mock.calls[0]![0] as AnalysisInput;
    expect(input.itemId).toBe(ITEM_ID);
    expect(input.photoIds).toEqual(["photo-2", "photo-1"]);
    expect(input.images).toHaveLength(2);
    expect(input.images[0]!.mimeType).toBe("image/jpeg");
    expect(input.images[0]!.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
    const payload = await response.json();
    expect(payload.analysis.demo).toBe(true);
  });

  it("returns 413 for oversized Content-Length and oversized streamed bodies", async () => {
    const oversizedHeader = await analyzePOST(
      makeJsonRequest(
        { itemId: ITEM_ID },
        { "content-length": String(MAX_ANALYZE_REQUEST_BYTES + 1) },
      ),
    );
    expect(oversizedHeader.status).toBe(413);
    const headerError = await oversizedHeader.json();
    expect(headerError.error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(headerError.error.message).toContain("too large");

    const oversizedBody = await analyzePOST(
      new Request("http://localhost/api/ai/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          itemId: ITEM_ID,
          hint: "x".repeat(MAX_ANALYZE_REQUEST_BYTES),
        }),
      }),
    );
    expect(oversizedBody.status).toBe(413);
    const bodyError = await oversizedBody.json();
    expect(bodyError.error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(mocks.photoListByItem).not.toHaveBeenCalled();
    expect(mocks.resolveAiProvider).not.toHaveBeenCalled();
  });

  it("rejects legacy base64 image payloads with a 400 validation error", async () => {
    const response = await analyzePOST(
      makeJsonRequest({
        itemId: ITEM_ID,
        hint: "camera",
        photoCount: 1,
        images: [{ mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,AAAA" }],
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
    expect(mocks.resolveAiProvider).not.toHaveBeenCalled();
  });

  it("returns ValidationError(400) when the saved item has no photos", async () => {
    mocks.photoListByItem.mockResolvedValue([]);
    const response = await analyzePOST(makeJsonRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.message).toContain("at least one photo");
    expect(mocks.resolveAiProvider).not.toHaveBeenCalled();
  });

  it("rejects spoofed image content with 415 UNSUPPORTED_IMAGE before calling the provider", async () => {
    const photo = photoRecord("photo-spoof");
    mocks.photoListByItem.mockResolvedValue([photo]);
    mocks.photoGetBlob.mockResolvedValue(
      new Blob([new Uint8Array(pngBytes)], { type: "image/jpeg" }),
    );
    const response = await analyzePOST(
      makeJsonRequest({ itemId: ITEM_ID, photoIds: [photo.id] }),
    );
    expect(response.status).toBe(415);
    const body = await response.json();
    expect(body.error.code).toBe("UNSUPPORTED_IMAGE");
    expect(body.error.message).not.toContain("base64");
    expect(mocks.resolveAiProvider).not.toHaveBeenCalled();
  });

  it("maps provider format errors to a safe 502 envelope without server error logs", async () => {
    const photo = photoRecord("photo-1");
    mocks.photoListByItem.mockResolvedValue([photo]);
    mocks.photoGetBlob.mockResolvedValue(
      new Blob([new Uint8Array(jpegBytes)], { type: "image/jpeg" }),
    );
    const analyze = vi.fn(async () => {
      throw new ProviderRequestError(
        "The AI analysis response did not match the expected format.",
        502,
      );
    });
    mocks.resolveAiProvider.mockReturnValue({
      id: "opencode",
      label: "OpenCode Console vision analysis",
      demo: false,
      analyze,
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await analyzePOST(
      makeJsonRequest({ itemId: ITEM_ID, photoIds: [photo.id] }),
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: {
        code: "PROVIDER_REQUEST_FAILED",
        message: "The AI analysis response did not match the expected format.",
      },
    });
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe("POST /api/listings/generate (minimal listing-context DTO)", () => {
  it("passes only allowlisted context to the provider and strips sensitive fields", async () => {
    const item = buildSampleItem(cameraSeed, USER_ID, NOW);
    const draft: ListingDraft = {
      ...buildDemoListing(item, NOW),
      source: "opencode",
      demo: false,
    };
    const generate = vi.fn(async (_input: unknown) => draft);
    mocks.resolveListingProvider.mockReturnValue({
      id: "opencode",
      label: "OpenCode Console listing writer",
      demo: false,
      generate,
    });
    const itemWithSensitive = {
      ...item,
      conditionNotes: "INTERNAL-NOTES-MARKER-route",
      costBasisCents: 432100,
      acquisitionSource: "ACQUISITION-MARKER-route",
      acquisitionDate: "2025-01-02",
      location: "LOCATION-MARKER-route",
      publication: null,
    };
    const response = await listingsGeneratePOST(
      makeJsonRequest({ item: itemWithSensitive }),
    );
    expect(response.status).toBe(200);
    expect(generate).toHaveBeenCalledTimes(1);
    const passed = generate.mock.calls[0]![0] as Record<string, unknown>;
    for (const key of [
      "conditionNotes",
      "costBasisCents",
      "acquisitionSource",
      "acquisitionDate",
      "location",
      "research",
      "publication",
      "sku",
      "userId",
    ]) {
      expect(passed).not.toHaveProperty(key);
    }
    const serialized = JSON.stringify(passed);
    expect(serialized).not.toContain("INTERNAL-NOTES-MARKER-route");
    expect(serialized).not.toContain("ACQUISITION-MARKER-route");
    expect(serialized).not.toContain("LOCATION-MARKER-route");
    expect(serialized).not.toContain("432100");
  });

  it("returns validation and provider errors as safe AppError envelopes", async () => {
    const generate = vi.fn(async () => {
      throw new ValidationError(
        "Add packed weight and package dimensions in the Shipping tab before generating a listing draft.",
      );
    });
    mocks.resolveListingProvider.mockReturnValue({
      id: "opencode",
      label: "OpenCode Console listing writer",
      demo: false,
      generate,
    });
    const item = toListingGenerationInput(buildSampleItem(cameraSeed, USER_ID, NOW));
    const validationResponse = await listingsGeneratePOST(
      makeJsonRequest({
        item: { ...item, weightOz: null, dimensions: null, shipping: null },
      }),
    );
    expect(validationResponse.status).toBe(400);
    expect((await validationResponse.json()).error.code).toBe("VALIDATION_ERROR");

    generate.mockRejectedValueOnce(
      new ProviderRequestError(
        "The AI listing response did not match the expected format.",
        502,
      ),
    );
    const providerResponse = await listingsGeneratePOST(makeJsonRequest({ item }));
    expect(providerResponse.status).toBe(502);
    expect(await providerResponse.json()).toEqual({
      error: {
        code: "PROVIDER_REQUEST_FAILED",
        message: "The AI listing response did not match the expected format.",
      },
    });
  });
});

describe("remote providers send bounded, minimal requests", () => {
  it("RemoteListingProvider omits internal notes, costs, acquisition, research, publication, and location", async () => {
    const item = buildSampleItem(cameraSeed, USER_ID, NOW);
    const draft = buildDemoListing(item, NOW);
    const bodies: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(typeof init?.body === "string" ? init.body : "");
        return Response.json({ listing: draft });
      }),
    );
    const provider = new RemoteListingProvider({
      id: "opencode",
      label: "AI listing writer",
    });
    const itemWithSensitive = {
      ...item,
      conditionNotes: "INTERNAL-REMOTE-MARKER",
      costBasisCents: 777777,
      acquisitionSource: "ACQ-REMOTE-MARKER",
      acquisitionDate: "2024-04-04",
      location: "LOC-REMOTE-MARKER",
    };
    const listing = await provider.generate(itemWithSensitive);
    expect(listing.title).toBe(draft.title);
    expect(bodies).toHaveLength(1);
    const sent = JSON.parse(bodies[0]!) as { item: Record<string, unknown> };
    expect(Object.keys(sent)).toEqual(["item"]);
    for (const key of [
      "conditionNotes",
      "costBasisCents",
      "acquisitionSource",
      "acquisitionDate",
      "location",
      "research",
      "publication",
      "sku",
      "userId",
    ]) {
      expect(sent.item).not.toHaveProperty(key);
    }
    expect(bodies[0]).not.toContain("INTERNAL-REMOTE-MARKER");
    expect(bodies[0]).not.toContain("777777");
    expect(bodies[0]).not.toContain("ACQ-REMOTE-MARKER");
    expect(bodies[0]).not.toContain("LOC-REMOTE-MARKER");
    expect(sent.item.researchMedianCents).toBe(item.research?.stats.medianCents ?? null);
  });

  it("RemoteAiAnalysisProvider sends ids/hint only, never image data URLs", async () => {
    const bodies: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(typeof init?.body === "string" ? init.body : "");
        return Response.json({ analysis: demoAnalysis() });
      }),
    );
    const provider = new RemoteAiAnalysisProvider();
    const analysis = await provider.analyze({
      hint: "Nikon camera",
      photoCount: 2,
      itemId: ITEM_ID,
      photoIds: ["photo-1", "photo-2"],
      images: [
        {
          mimeType: "image/jpeg",
          dataUrl: `data:image/jpeg;base64,${"A".repeat(120000)}`,
        },
      ],
    });
    expect(analysis.demo).toBe(true);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.length).toBeLessThan(500);
    expect(JSON.parse(bodies[0]!)).toEqual({
      itemId: ITEM_ID,
      photoIds: ["photo-1", "photo-2"],
      hint: "Nikon camera",
      photoCount: 2,
    });
    expect(bodies[0]).not.toContain("data:image");
  });
});

describe("POST /api/images/enhance (bounded multipart input)", () => {
  it("enhances a valid image and returns JPEG bytes", async () => {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(jpegBytes)], { type: "image/jpeg" }),
      "photo.jpg",
    );
    const response = await enhancePOST(
      new Request("http://localhost/api/images/enhance", { method: "POST", body: form }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
  });

  it("returns 413 when the file or request exceeds the safe body caps", async () => {
    const oversizedFile = new Blob([new Uint8Array(MAX_ENHANCE_INPUT_BYTES + 1)], {
      type: "image/jpeg",
    });
    const form = new FormData();
    form.append("file", oversizedFile, "huge.jpg");
    const fileTooLarge = await enhancePOST(
      new Request("http://localhost/api/images/enhance", { method: "POST", body: form }),
    );
    expect(fileTooLarge.status).toBe(413);
    const fileError = await fileTooLarge.json();
    expect(fileError.error.code).toBe("IMAGE_TOO_LARGE");
    expect(fileError.error.message).toContain("3.5 MB");
    expect(fileError.error.message).not.toContain("15 MB");

    const requestTooLarge = await enhancePOST(
      new Request("http://localhost/api/images/enhance", {
        method: "POST",
        headers: {
          "content-type": "multipart/form-data; boundary=x",
          "content-length": String(MAX_ENHANCE_REQUEST_BYTES + 1),
        },
        body: "x",
      }),
    );
    expect(requestTooLarge.status).toBe(413);
    const requestError = await requestTooLarge.json();
    expect(requestError.error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(requestError.error.message).toContain("3.5 MB");
  });

  it("rejects spoofed content types with 415 before enhancement", async () => {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(pngBytes)], { type: "image/jpeg" }),
      "spoofed.jpg",
    );
    const response = await enhancePOST(
      new Request("http://localhost/api/images/enhance", { method: "POST", body: form }),
    );
    expect(response.status).toBe(415);
    expect((await response.json()).error.code).toBe("UNSUPPORTED_IMAGE");
  });
});
