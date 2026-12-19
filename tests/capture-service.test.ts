import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiAnalysisProvider } from "@/features/analysis/types";
import { demoAiAnalysisProvider } from "@/features/analysis/demo-provider";
import {
  captureNewItem,
  type CaptureDeps,
  type CapturePhotoInput,
  type CaptureStage,
} from "@/features/capture/capture-service";
import { LocalInventoryRepository } from "@/features/inventory/local-repository";
import { demoListingGenerationProvider } from "@/features/listings/generation";
import { LocalPhotoRepository } from "@/features/photos/local-repository";
import { demoResearchProvider } from "@/features/research/demo-provider";
import { createLocalDatabase, type FlipKitDexie } from "@/lib/db/dexie";

const USER = "local-owner";
const NOW = new Date("2026-12-18T12:00:00.000Z");
const DB_NAME = `flipkit-capture-${Math.random().toString(36).slice(2)}`;

let db: FlipKitDexie;
let inventory: LocalInventoryRepository;
let photos: LocalPhotoRepository;

beforeEach(() => {
  db = createLocalDatabase(DB_NAME);
  inventory = new LocalInventoryRepository(db);
  photos = new LocalPhotoRepository(db);
});

afterEach(async () => {
  await db.delete();
});

const jpegPhoto: CapturePhotoInput = {
  blob: new Blob(["fake-original-image"], { type: "image/jpeg" }),
  fileName: "camera.jpg",
  width: 1200,
  height: 1200,
  mimeType: "image/jpeg",
};

function makeDeps(overrides: Partial<CaptureDeps> = {}): CaptureDeps {
  return {
    inventory,
    photos,
    ai: demoAiAnalysisProvider,
    research: demoResearchProvider,
    listing: demoListingGenerationProvider,
    enhancePhoto: vi.fn(async () => ({
      blob: new Blob(["enhanced-image"], { type: "image/jpeg" }),
      width: 1000,
      height: 1000,
      mimeType: "image/jpeg",
    })),
    toDataUrl: vi.fn(async () => "data:image/jpeg;base64,AAAA"),
    now: () => NOW,
    ...overrides,
  };
}

describe("capture flow and analysis pipeline", () => {
  it("creates an item, stores photos, enhances them, and completes the full pipeline", async () => {
    const stages: CaptureStage[] = [];
    const deps = makeDeps({ onProgress: (stage) => stages.push(stage) });
    const result = await captureNewItem(deps, {
      userId: USER,
      hint: "Nikon FG-20 35mm film camera with 50mm lens",
      photos: [jpegPhoto],
      autoEnhance: true,
    });

    expect(result.analysisFailed).toBe(false);
    expect(result.warnings).toEqual([]);
    expect(stages).toEqual([
      "saving",
      "enhancing",
      "analyzing",
      "researching",
      "pricing",
      "shipping",
      "drafting",
      "finalizing",
    ]);

    const item = result.item;
    expect(item.status).toBe("ready");
    expect(item.title).toContain("Nikon FG-20");
    expect(item.brand).toBe("Nikon");
    expect(item.conditionGrade).toBe("good");
    expect(item.aiAnalysis?.demo).toBe(true);
    expect(item.research?.demo).toBe(true);
    expect(item.research?.comps).toHaveLength(6);
    expect(item.pricing?.recommendedCents).toBeGreaterThan(0);
    expect(item.listingPriceCents).toBe(item.pricing?.recommendedCents);
    expect(item.shipping?.source).toBe("estimate");
    expect(item.listing?.demo).toBe(true);
    expect(item.listing?.title.length).toBeLessThanOrEqual(80);
    expect(item.publication).toBeNull();
    expect(item.weightOz).toBe(34);
    expect(item.dimensions).toEqual({ lengthIn: 8, widthIn: 7, heightIn: 6 });
    expect(item.createdAt).toBe(NOW.toISOString());

    const stored = await inventory.get(USER, item.id);
    expect(stored?.listing).not.toBeNull();
    expect(stored?.research?.comps).toHaveLength(6);

    const storedPhotos = await photos.listByItem(USER, item.id);
    expect(storedPhotos).toHaveLength(2);
    const original = storedPhotos.find((photo) => photo.role === "original");
    const enhanced = storedPhotos.find((photo) => photo.role === "enhanced");
    expect(original).toBeDefined();
    expect(enhanced?.parentId).toBe(original?.id);
    expect(await (await photos.getBlob(original!))?.text()).toBe("fake-original-image");
    expect(await (await photos.getBlob(enhanced!))?.text()).toBe("enhanced-image");
    expect(deps.enhancePhoto).toHaveBeenCalledTimes(1);
  });

  it("keeps originals only when auto-enhance is disabled", async () => {
    const deps = makeDeps();
    const result = await captureNewItem(deps, {
      userId: USER,
      hint: "Sony wireless headphones",
      photos: [jpegPhoto],
      autoEnhance: false,
    });
    expect(result.analysisFailed).toBe(false);
    expect(deps.enhancePhoto).not.toHaveBeenCalled();
    const storedPhotos = await photos.listByItem(USER, result.item.id);
    expect(storedPhotos).toHaveLength(1);
    expect(storedPhotos[0]?.role).toBe("original");
  });

  it("keeps the original photo when enhancement fails and records a warning", async () => {
    const deps = makeDeps({
      enhancePhoto: vi.fn(async () => {
        throw new Error("Sharp unavailable");
      }),
    });
    const result = await captureNewItem(deps, {
      userId: USER,
      hint: "Nikon FG-20 camera",
      photos: [jpegPhoto],
      autoEnhance: true,
    });
    expect(result.analysisFailed).toBe(false);
    expect(
      result.warnings.some((warning) => warning.includes("could not be enhanced")),
    ).toBe(true);
    const storedPhotos = await photos.listByItem(USER, result.item.id);
    expect(storedPhotos).toHaveLength(1);
    expect(storedPhotos[0]?.role).toBe("original");
  });

  it("saves the item and photos even when AI analysis fails, leaving it as a draft", async () => {
    const failingAi: AiAnalysisProvider = {
      id: "failing",
      label: "Failing provider",
      demo: false,
      analyze: vi.fn(async () => {
        throw new Error("Provider offline");
      }),
    };
    const deps = makeDeps({ ai: failingAi });
    const result = await captureNewItem(deps, {
      userId: USER,
      hint: "Nikon camera",
      photos: [jpegPhoto],
      autoEnhance: false,
    });
    expect(result.analysisFailed).toBe(true);
    expect(result.item.status).toBe("draft");
    expect(result.warnings.some((warning) => warning.includes("Provider offline"))).toBe(
      true,
    );
    expect(result.item.aiAnalysis).toBeNull();
    expect(await photos.listByItem(USER, result.item.id)).toHaveLength(1);
    const stored = await inventory.get(USER, result.item.id);
    expect(stored?.status).toBe("draft");
  });

  it("rolls back the partial item and saved photos when photo persistence fails", async () => {
    const originalSave = photos.save.bind(photos);
    let saveAttempts = 0;
    vi.spyOn(photos, "save").mockImplementation(async (userId, photo, blob) => {
      saveAttempts += 1;
      if (saveAttempts === 2) throw new Error("IndexedDB quota exceeded");
      return originalSave(userId, photo, blob);
    });
    const deleteByItem = vi.spyOn(photos, "deleteByItem");

    const failure = captureNewItem(makeDeps(), {
      userId: USER,
      hint: "Nikon camera",
      photos: [jpegPhoto, { ...jpegPhoto, fileName: "second.jpg" }],
      autoEnhance: false,
    });
    await expect(failure).rejects.toThrow("Could not save the item's photos");
    await expect(failure).rejects.toThrow("rolled back");

    expect(saveAttempts).toBe(2);
    expect(deleteByItem).toHaveBeenCalledTimes(1);
    expect(await inventory.list(USER)).toEqual([]);
    expect(await db.photos.count()).toBe(0);
  });

  it("rejects capture without photos or with too many photos", async () => {
    const deps = makeDeps();
    await expect(
      captureNewItem(deps, {
        userId: USER,
        hint: "Nothing",
        photos: [],
        autoEnhance: false,
      }),
    ).rejects.toThrow("Add at least one photo");
    await expect(
      captureNewItem(deps, {
        userId: USER,
        hint: "Too many",
        photos: Array.from({ length: 13 }, (_, index) => ({
          ...jpegPhoto,
          fileName: `${index}.jpg`,
        })),
        autoEnhance: false,
      }),
    ).rejects.toThrow("up to 12 photos");
    expect(await inventory.list(USER)).toEqual([]);
  });
});
