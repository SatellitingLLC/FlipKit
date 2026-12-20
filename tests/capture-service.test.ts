import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiAnalysisProvider, AnalysisInput } from "@/features/analysis/types";
import {
  buildDemoAnalysis,
  demoAiAnalysisProvider,
} from "@/features/analysis/demo-provider";
import {
  captureNewItem,
  type CaptureDeps,
  type CapturePhotoInput,
  type CaptureStage,
} from "@/features/capture/capture-service";
import type {
  InventoryCreateInput,
  InventoryItem,
  InventoryRepository,
  InventoryUpdate,
} from "@/features/inventory/types";
import { demoListingGenerationProvider } from "@/features/listings/generation";
import type {
  PhotoRecord,
  PhotoRepository,
  SavePhotoRecord,
} from "@/features/photos/types";
import { demoResearchProvider } from "@/features/research/demo-provider";
import { generateSku, newId } from "@/lib/ids";

const USER = "user-1";
const NOW = new Date("2026-12-18T12:00:00.000Z");

class InMemoryInventoryRepository implements InventoryRepository {
  private readonly items = new Map<string, InventoryItem>();

  async list(userId: string): Promise<InventoryItem[]> {
    return [...this.items.values()]
      .filter((item) => item.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(userId: string, id: string): Promise<InventoryItem | null> {
    const item = this.items.get(id);
    return item && item.userId === userId ? item : null;
  }

  async create(input: InventoryCreateInput): Promise<InventoryItem> {
    const now = new Date().toISOString();
    const id = input.id ?? newId();
    if (this.items.has(id)) throw new Error(`An item with id ${id} already exists.`);
    const item: InventoryItem = {
      id,
      userId: input.userId,
      sku: input.sku ?? generateSku(id),
      title: input.title?.trim() || input.hint?.trim() || "Untitled item",
      category: input.category ?? "",
      brand: input.brand ?? "",
      model: input.model ?? "",
      description: input.description ?? "",
      status: input.status ?? "draft",
      conditionGrade: input.conditionGrade ?? "good",
      conditionScore: input.conditionScore ?? 7,
      conditionSummary: input.conditionSummary ?? "",
      conditionNotes: input.conditionNotes ?? "",
      defects: input.defects ?? [],
      costBasisCents: input.costBasisCents ?? 0,
      targetPriceCents: input.targetPriceCents ?? null,
      listingPriceCents: input.listingPriceCents ?? null,
      currency: "USD",
      quantity: 1,
      tags: input.tags ?? [],
      location: input.location ?? "",
      acquisitionSource: input.acquisitionSource ?? "",
      acquisitionDate: input.acquisitionDate ?? null,
      weightOz: input.weightOz ?? null,
      dimensions: input.dimensions ?? null,
      fragile: input.fragile ?? false,
      aiAnalysis: input.aiAnalysis ?? null,
      research: input.research ?? null,
      pricing: input.pricing ?? null,
      shipping: input.shipping ?? null,
      listing: input.listing ?? null,
      publication: input.publication ?? null,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    this.items.set(id, item);
    return item;
  }

  async update(
    userId: string,
    id: string,
    patch: InventoryUpdate,
  ): Promise<InventoryItem> {
    const existing = await this.get(userId, id);
    if (!existing) throw new Error("Inventory item not found.");
    const updated: InventoryItem = {
      ...existing,
      ...patch,
      id: existing.id,
      userId: existing.userId,
      sku: existing.sku,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.items.set(id, updated);
    return updated;
  }

  async delete(userId: string, id: string): Promise<void> {
    const existing = await this.get(userId, id);
    if (existing) this.items.delete(id);
  }

  async clear(userId: string): Promise<void> {
    for (const [id, item] of this.items) {
      if (item.userId === userId) this.items.delete(id);
    }
  }
}

class InMemoryPhotoRepository implements PhotoRepository {
  readonly kind = "supabase" as const;
  private readonly photos = new Map<string, PhotoRecord>();
  private readonly blobs = new Map<string, Blob>();

  async listByItem(userId: string, itemId: string): Promise<PhotoRecord[]> {
    return [...this.photos.values()]
      .filter((photo) => photo.userId === userId && photo.itemId === itemId)
      .sort(
        (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
      );
  }

  async getBlob(photo: PhotoRecord): Promise<Blob | null> {
    return this.blobs.get(photo.id) ?? null;
  }

  async save(userId: string, photo: SavePhotoRecord, blob: Blob): Promise<PhotoRecord> {
    const id = photo.id ?? newId();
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
      createdAt: photo.createdAt ?? new Date().toISOString(),
      storagePath: photo.storagePath ?? null,
    };
    this.photos.set(id, record);
    this.blobs.set(id, blob);
    return record;
  }

  async updateSortOrder(
    userId: string,
    photoId: string,
    sortOrder: number,
  ): Promise<PhotoRecord | null> {
    const photo = this.photos.get(photoId);
    if (!photo || photo.userId !== userId) return null;
    const updated = { ...photo, sortOrder };
    this.photos.set(photoId, updated);
    return updated;
  }

  async delete(userId: string, photoId: string): Promise<void> {
    const photo = this.photos.get(photoId);
    if (!photo || photo.userId !== userId) return;
    if (photo.role === "original") {
      for (const [id, child] of this.photos) {
        if (child.parentId === photoId && child.userId === userId) {
          this.photos.delete(id);
          this.blobs.delete(id);
        }
      }
    }
    this.photos.delete(photoId);
    this.blobs.delete(photoId);
  }

  async deleteByItem(userId: string, itemId: string): Promise<void> {
    for (const [id, photo] of this.photos) {
      if (photo.userId === userId && photo.itemId === itemId) {
        this.photos.delete(id);
        this.blobs.delete(id);
      }
    }
  }

  count(): number {
    return this.photos.size;
  }
}

let inventory: InMemoryInventoryRepository;
let photos: InMemoryPhotoRepository;

beforeEach(() => {
  inventory = new InMemoryInventoryRepository();
  photos = new InMemoryPhotoRepository();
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
      if (saveAttempts === 2) throw new Error("Photo storage upload failed");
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
    expect(photos.count()).toBe(0);
  });

  it("clamps a 240-character hint to a <=200-character title while preserving the full hint", async () => {
    const hint = `${"Vintage camera note ".repeat(11)}Vintage camera note!`;
    expect(hint).toHaveLength(240);
    const analyze = vi.fn(async (input: AnalysisInput) => buildDemoAnalysis(input, NOW));
    const ai: AiAnalysisProvider = {
      id: "opencode",
      label: "Preview AI",
      demo: false,
      analyze,
    };
    const createSpy = vi.spyOn(inventory, "create");
    const result = await captureNewItem(makeDeps({ ai }), {
      userId: USER,
      hint,
      photos: [jpegPhoto],
      autoEnhance: false,
    });

    expect(result.analysisFailed).toBe(false);
    const createInput = createSpy.mock.calls[0]![0];
    expect(createInput.hint).toBe(hint);
    expect(createInput.title?.length).toBeGreaterThan(0);
    expect(createInput.title!.length).toBeLessThanOrEqual(200);
    expect(result.item.title.length).toBeLessThanOrEqual(200);
    const stored = await inventory.get(USER, result.item.id);
    expect(stored?.title.length).toBeLessThanOrEqual(200);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect((analyze.mock.calls[0]![0] as AnalysisInput).hint).toBe(hint);
  });

  it("passes persisted photo ids to the AI provider instead of base64 image data", async () => {
    const analyze = vi.fn(async (input: AnalysisInput) => buildDemoAnalysis(input, NOW));
    const ai: AiAnalysisProvider = {
      id: "opencode",
      label: "Preview AI",
      demo: false,
      analyze,
    };
    const result = await captureNewItem(makeDeps({ ai }), {
      userId: USER,
      hint: "Nikon FG-20 camera",
      photos: [jpegPhoto],
      autoEnhance: false,
    });
    expect(result.analysisFailed).toBe(false);
    const storedPhotos = await photos.listByItem(USER, result.item.id);
    const originalIds = storedPhotos
      .filter((photo) => photo.role === "original")
      .map((photo) => photo.id);
    expect(analyze).toHaveBeenCalledTimes(1);
    const input = analyze.mock.calls[0]![0];
    expect(input.itemId).toBe(result.item.id);
    expect(input.photoIds).toEqual(originalIds);
    expect(input.images).toEqual([]);
    expect(JSON.stringify(input)).not.toContain("base64");
  });

  it("does not invent demo shipping defaults for a live analysis item with missing measurements", async () => {
    const liveAnalysis = {
      ...buildDemoAnalysis(
        { hint: "Nikon FG-20 camera", photoCount: 1, images: [] },
        NOW,
      ),
      source: "openrouter" as const,
      demo: false,
      profileId: "openrouter",
    };
    const ai: AiAnalysisProvider = {
      id: "opencode",
      label: "Preview AI",
      demo: false,
      analyze: vi.fn(async () => liveAnalysis),
    };
    const result = await captureNewItem(makeDeps({ ai }), {
      userId: USER,
      hint: "Nikon FG-20 camera",
      photos: [jpegPhoto],
      autoEnhance: false,
    });
    expect(result.analysisFailed).toBe(false);
    expect(result.item.weightOz).toBeNull();
    expect(result.item.dimensions).toBeNull();
    expect(result.item.fragile).toBe(false);
    expect(result.item.shipping).toBeNull();
    expect(result.warnings.join(" ")).toMatch(
      /Shipping estimate skipped: Shipping measurements are missing/,
    );
    expect(result.item.aiAnalysis?.demo).toBe(false);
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
