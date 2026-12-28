import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { AiAnalysisProvider, AnalysisInput } from "@/features/analysis/types";
import {
  captureNewItem,
  createPendingCapture,
  MAX_CAPTURE_HINT_LENGTH,
  type CaptureDeps,
  type CapturePhotoInput,
  type CaptureStage,
} from "@/features/capture/capture-service";
import { runItemAnalysisPipeline } from "@/features/inventory/pipeline";
import type {
  ClaimCaptureProcessingInput,
  InventoryCreateInput,
  InventoryItem,
  InventoryRepository,
  InventoryUpdate,
} from "@/features/inventory/types";
import {
  MISSING_LISTING_PACKAGE_MESSAGE,
  defaultListingPackage,
  normalizeListingQuantity,
  toListingGenerationInput,
  truncateTitle,
} from "@/features/listings/generation";
import type {
  ListingDraft,
  ListingGenerationInput,
  ListingGenerationProvider,
} from "@/features/listings/types";
import type {
  PhotoRecord,
  PhotoRepository,
  SavePhotoRecord,
} from "@/features/photos/types";
import { ValidationError } from "@/lib/errors";
import { generateSku, newId } from "@/lib/ids";
import {
  liveAnalysisProvider,
  liveResearchProvider,
  makeLiveAnalysis,
  makeLiveResearch,
} from "./helpers/live-stubs";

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
      captureFlow: input.captureFlow ?? "photo_only",
      conditionPreference: input.conditionPreference ?? "auto",
      stockPhotosEnabled: input.stockPhotosEnabled ?? false,
      autoEnhance: input.autoEnhance ?? true,
      captureHint: input.captureHint ?? input.hint ?? "",
      processingStage: input.processingStage ?? null,
      processingError: input.processingError ?? null,
      processingWarnings: input.processingWarnings ?? [],
      publicToken: input.publicToken ?? crypto.randomUUID(),
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    this.items.set(id, item);
    return item;
  }

  claimCaptureProcessing(
    userId: string,
    itemId: string,
    input: ClaimCaptureProcessingInput,
  ): Promise<InventoryItem | null> {
    const existing = this.items.get(itemId);
    if (!existing || existing.userId !== userId || existing.status !== "analyzing") {
      return Promise.resolve(null);
    }
    const stageMatches = input.stages.includes(existing.processingStage ?? "");
    const stale =
      Boolean(input.staleBeforeIso) &&
      existing.processingStage !== null &&
      existing.updatedAt < input.staleBeforeIso!;
    if (!stageMatches && !stale) return Promise.resolve(null);
    const updated: InventoryItem = {
      ...existing,
      processingStage: input.nextStage,
      updatedAt: new Date().toISOString(),
    };
    this.items.set(itemId, updated);
    return Promise.resolve(updated);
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
let jpegBytes: Buffer;
let jpegPhoto: CapturePhotoInput = {
  blob: new Blob(["pending-image"], { type: "image/jpeg" }),
  fileName: "camera.jpg",
};

beforeAll(async () => {
  jpegBytes = await sharp({
    create: {
      width: 16,
      height: 16,
      channels: 3,
      background: { r: 90, g: 120, b: 60 },
    },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
  jpegPhoto = {
    blob: new Blob([new Uint8Array(jpegBytes)], { type: "image/jpeg" }),
    fileName: "camera.jpg",
  };
});

beforeEach(() => {
  inventory = new InMemoryInventoryRepository();
  photos = new InMemoryPhotoRepository();
});

function liveListingStub(): ListingGenerationProvider {
  return {
    id: "opencode",
    label: "OpenCode Console listing writer",
    generate: vi.fn(async (item: ListingGenerationInput): Promise<ListingDraft> => {
      const input = toListingGenerationInput(item);
      const pkg = defaultListingPackage(input);
      const priceCents = item.listingPriceCents ?? item.pricing?.recommendedCents ?? 1999;
      if (!item.shipping) throw new ValidationError(MISSING_LISTING_PACKAGE_MESSAGE);
      const timestamp = NOW.toISOString();
      return {
        source: "opencode",
        generatedAt: timestamp,
        updatedAt: timestamp,
        title: truncateTitle(item.title),
        description: `${item.description}\n\nCONDITION\n${item.conditionSummary}\n\nDETAILS\nBrand: ${item.brand}\n\nSHIPPING\nShips with tracking.\n\nRETURNS\n30-day returns accepted.`,
        categoryPath: item.category,
        categoryId: "",
        conditionGrade: item.conditionGrade,
        conditionDescription: item.conditionSummary.slice(0, 1000),
        priceCents,
        currency: "USD",
        quantity: normalizeListingQuantity(item.quantity),
        itemSpecifics: [{ name: "Brand", value: item.brand || "Unbranded" }],
        keywords: item.tags.slice(0, 13),
        shippingStrategy: item.shipping.freeShippingSuggested
          ? "free_shipping"
          : "buyer_pays",
        shippingCostCents: item.shipping.recommendedCostCents,
        returns:
          "30-day returns accepted. Buyer pays return shipping unless the item arrives not as described.",
        package: pkg,
        status: "ready",
        disclaimer: "Listing draft written by a local live test stub.",
      };
    }),
  };
}

function makeDeps(overrides: Partial<CaptureDeps> = {}): CaptureDeps {
  return {
    inventory,
    photos,
    ai: liveAnalysisProvider(),
    research: liveResearchProvider(),
    listing: liveListingStub(),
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
    expect(result.warnings.join(" ")).toContain("Shipping measurements are missing");
    expect(result.warnings.join(" ")).toContain("Listing draft could not be generated");

    const item = result.item;
    expect(item.status).toBe("ready");
    expect(item.title).toContain("Nikon FG-20");
    expect(item.brand).toBe("Nikon");
    expect(item.conditionGrade).toBe("good");
    expect(item.aiAnalysis).not.toHaveProperty("demo");
    expect(item.aiAnalysis?.source).toBe("opencode");
    expect(item.research).not.toHaveProperty("demo");
    expect(item.research?.source).toBe("ebay_browse");
    expect(item.research?.comps).toHaveLength(6);
    expect(item.pricing?.recommendedCents).toBeGreaterThan(0);
    expect(item.listingPriceCents).toBe(item.pricing?.recommendedCents);
    expect(item.shipping).toBeNull();
    expect(item.listing).toBeNull();
    expect(item.publication).toBeNull();
    expect(item.weightOz).toBeNull();
    expect(item.dimensions).toBeNull();
    expect(item.fragile).toBe(false);
    expect(item.createdAt).toBe(NOW.toISOString());

    const stored = await inventory.get(USER, item.id);
    expect(stored?.listing).toBeNull();
    expect(stored?.shipping).toBeNull();
    expect(stored?.research?.comps).toHaveLength(6);

    const storedPhotos = await photos.listByItem(USER, item.id);
    expect(storedPhotos).toHaveLength(2);
    const original = storedPhotos.find((photo) => photo.role === "original");
    const enhanced = storedPhotos.find((photo) => photo.role === "enhanced");
    expect(original).toBeDefined();
    expect(enhanced?.parentId).toBe(original?.id);
    const originalBlob = await photos.getBlob(original!);
    expect(Buffer.from(await originalBlob!.arrayBuffer()).equals(jpegBytes)).toBe(true);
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

  it("persists draft when legacy capture fails before the pipeline can restore the status", async () => {
    const originalUpdate = inventory.update.bind(inventory);
    let failed = false;
    vi.spyOn(inventory, "update").mockImplementation(async (userId, id, patch) => {
      if (!failed && patch.status === "analyzing") {
        failed = true;
        throw new Error("Temporary status update failure");
      }
      return originalUpdate(userId, id, patch);
    });
    const deps = makeDeps({
      ai: liveAnalysisProvider(async () => makeLiveAnalysis()),
    });
    const result = await captureNewItem(deps, {
      userId: USER,
      hint: "Nikon camera",
      photos: [jpegPhoto],
      autoEnhance: false,
    });
    expect(failed).toBe(true);
    expect(result.analysisFailed).toBe(true);
    expect(result.item.status).toBe("draft");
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
    const analyze = vi.fn(async (_input: AnalysisInput) => makeLiveAnalysis());
    const ai: AiAnalysisProvider = {
      id: "opencode",
      label: "Preview AI",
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

  it("clamps hints longer than 240 characters for both capture entry points", async () => {
    const longHint = `  ${"Vintage camera note ".repeat(16)}  `;
    expect(longHint.trim().length).toBeGreaterThan(MAX_CAPTURE_HINT_LENGTH);
    const expected = longHint.trim().slice(0, MAX_CAPTURE_HINT_LENGTH);
    const createSpy = vi.spyOn(inventory, "create");
    const analyze = vi.fn(async (_input: AnalysisInput) => makeLiveAnalysis());

    const pending = await createPendingCapture(
      { inventory, photos, now: () => NOW },
      {
        userId: USER,
        hint: longHint,
        photos: [jpegPhoto],
        captureFlow: "photo_only",
        conditionPreference: "auto",
        stockPhotosEnabled: false,
        autoEnhance: false,
      },
    );
    expect(pending.item.captureHint).toBe(expected);
    expect(pending.item.captureHint.length).toBe(MAX_CAPTURE_HINT_LENGTH);
    expect(createSpy.mock.calls[0]![0].hint).toBe(expected);
    expect(createSpy.mock.calls[0]![0].title!.length).toBeLessThanOrEqual(200);

    const legacy = await captureNewItem(makeDeps({ ai: liveAnalysisProvider(analyze) }), {
      userId: USER,
      hint: longHint,
      photos: [jpegPhoto],
      autoEnhance: false,
    });
    expect(legacy.analysisFailed).toBe(false);
    expect(createSpy.mock.calls[1]![0].hint).toBe(expected);
    expect(createSpy.mock.calls[1]![0].captureHint).toBe(expected);
    expect(createSpy.mock.calls[1]![0].title!.length).toBeLessThanOrEqual(200);
    expect((analyze.mock.calls[0]![0] as AnalysisInput).hint).toBe(expected);
  });

  it("passes persisted photo ids to the AI provider instead of base64 image data", async () => {
    const analyze = vi.fn(async (_input: AnalysisInput) => makeLiveAnalysis());
    const ai: AiAnalysisProvider = {
      id: "opencode",
      label: "Preview AI",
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

  it("keeps missing measurements and explicit fragile=false for live analysis with no shipping estimate", async () => {
    const results = await captureNewItem(makeDeps(), {
      userId: USER,
      hint: "Nikon FG-20 camera",
      photos: [jpegPhoto],
      autoEnhance: false,
    });
    expect(results.analysisFailed).toBe(false);
    expect(results.item.weightOz).toBeNull();
    expect(results.item.dimensions).toBeNull();
    expect(results.item.fragile).toBe(false);
    expect(results.item.shipping).toBeNull();
    expect(results.item.listing).toBeNull();
    expect(results.warnings.join(" ")).toMatch(
      /Shipping estimate skipped: Shipping measurements are missing/,
    );
    expect(results.item.aiAnalysis).not.toHaveProperty("demo");
    expect(results.item.research).not.toHaveProperty("demo");
  });

  it("fails closed during capture when the AI provider is not configured", async () => {
    const analyze = vi.fn(async () => {
      throw new Error("OPENCODE_API_KEY is required");
    });
    const result = await captureNewItem(
      makeDeps({
        ai: liveAnalysisProvider(analyze),
        research: liveResearchProvider(async () => makeLiveResearch()),
      }),
      {
        userId: USER,
        hint: "Nikon camera",
        photos: [jpegPhoto],
        autoEnhance: false,
      },
    );
    expect(result.analysisFailed).toBe(true);
    expect(result.item.status).toBe("draft");
    expect(result.warnings.join(" ")).toContain("OPENCODE_API_KEY is required");
    expect(result.item.aiAnalysis).toBeNull();
  });

  it("completes the live pipeline with shipping and listing success when measurements exist", async () => {
    const createdAt = NOW.toISOString();
    const created = await inventory.create({
      id: "measured-item-1",
      userId: USER,
      title: "Nikon FG-20 camera",
      hint: "Nikon FG-20 camera",
      weightOz: 34,
      dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
      fragile: false,
    });
    const result = await runItemAnalysisPipeline(
      {
        inventory,
        ai: liveAnalysisProvider(),
        research: liveResearchProvider(),
        listing: liveListingStub(),
        now: () => NOW,
      },
      {
        item: { ...created, createdAt, updatedAt: created.updatedAt },
        hint: "Nikon FG-20 camera",
        photoCount: 1,
        photoIds: [],
      },
    );
    expect(result.warnings).toEqual([]);
    expect(result.item.aiAnalysis).not.toHaveProperty("demo");
    expect(result.item.research).not.toHaveProperty("demo");
    expect(result.item.shipping?.source).toBe("estimate");
    expect(result.item.shipping?.package.fragile).toBe(false);
    expect(result.item.listing).not.toBeNull();
    expect(result.item.listing).not.toHaveProperty("demo");
    expect(result.item.listing?.source).toBe("opencode");
    expect(result.item.weightOz).toBe(34);
    expect(result.item.dimensions).toEqual({ lengthIn: 8, widthIn: 7, heightIn: 6 });
    expect(result.item.fragile).toBe(false);
  });

  it("keeps a ready item ready during re-analysis and clears stale processing fields", async () => {
    const created = await inventory.create({
      id: "reanalysis-ready-1",
      userId: USER,
      title: "Nikon FG-20 camera",
      hint: "Nikon FG-20 camera",
      status: "ready",
      weightOz: 34,
      dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
      fragile: false,
      processingStage: "analyzing",
      processingError: "Old error",
      processingWarnings: ["Old warning"],
    });
    let statusDuringResearch: string | null = null;
    let statusDuringListing: string | null = null;
    const research = liveResearchProvider(async () => {
      statusDuringResearch = (await inventory.get(USER, created.id))?.status ?? null;
      return makeLiveResearch();
    });
    const baseListing = liveListingStub();
    const listing: ListingGenerationProvider = {
      id: baseListing.id,
      label: baseListing.label,
      generate: async (item) => {
        statusDuringListing = (await inventory.get(USER, created.id))?.status ?? null;
        return (baseListing.generate as (input: typeof item) => Promise<ListingDraft>)(
          item,
        );
      },
    };
    const updates: InventoryUpdate[] = [];
    const originalUpdate = inventory.update.bind(inventory);
    vi.spyOn(inventory, "update").mockImplementation(async (userId, id, patch) => {
      updates.push(patch);
      return originalUpdate(userId, id, patch);
    });

    const result = await runItemAnalysisPipeline(
      { inventory, ai: liveAnalysisProvider(), research, listing, now: () => NOW },
      {
        item: created,
        hint: "Nikon FG-20 camera",
        photoCount: 1,
        photoIds: [],
      },
    );

    expect(statusDuringResearch).toBe("ready");
    expect(statusDuringListing).toBe("ready");
    expect(updates.some((patch) => patch.status === "analyzing")).toBe(false);
    expect(result.item.status).toBe("ready");
    expect(result.item.processingStage).toBeNull();
    expect(result.item.processingError).toBeNull();
    expect(result.item.processingWarnings).toEqual([]);
  });

  it("restores a ready item's status instead of leaving it analyzing when re-analysis fails", async () => {
    const created = await inventory.create({
      id: "reanalysis-failure-1",
      userId: USER,
      title: "Nikon FG-20 camera",
      hint: "Nikon FG-20 camera",
      status: "ready",
      weightOz: 34,
      dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
      fragile: false,
    });
    const failingAi: AiAnalysisProvider = {
      id: "failing",
      label: "Failing provider",
      analyze: vi.fn(async () => {
        throw new Error("Provider offline");
      }),
    };

    await expect(
      runItemAnalysisPipeline(
        {
          inventory,
          ai: failingAi,
          research: liveResearchProvider(),
          listing: liveListingStub(),
          now: () => NOW,
        },
        {
          item: created,
          hint: "Nikon FG-20 camera",
          photoCount: 1,
          photoIds: [],
        },
      ),
    ).rejects.toThrow("Provider offline");

    const stored = await inventory.get(USER, created.id);
    expect(stored?.status).toBe("ready");
  });

  it("uses photo-only new condition copy in the listing override", async () => {
    const created = await inventory.create({
      id: "photo-only-new-1",
      userId: USER,
      title: "Nikon FG-20 camera",
      hint: "Nikon FG-20 camera",
      status: "ready",
      weightOz: 34,
      dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
      fragile: false,
    });

    const result = await runItemAnalysisPipeline(
      {
        inventory,
        ai: liveAnalysisProvider(),
        research: liveResearchProvider(),
        listing: liveListingStub(),
        now: () => NOW,
      },
      {
        item: created,
        hint: "Nikon FG-20 camera",
        photoCount: 1,
        photoIds: [],
        captureFlow: "photo_only",
        conditionPreference: "new",
        stockPhotosEnabled: false,
      },
    );

    expect(result.item.conditionGrade).toBe("new");
    expect(result.item.conditionSummary).toBe(
      "New condition as selected during capture.",
    );
    expect(result.item.listing?.conditionGrade).toBe("new");
    expect(result.item.listing?.conditionDescription).toBe(
      "New condition as selected during capture.",
    );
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

describe("createPendingCapture", () => {
  it("creates a queued analyzing item with resolved flow fields and original photos", async () => {
    const deps = { inventory, photos, now: () => NOW };
    const { item } = await createPendingCapture(deps, {
      userId: USER,
      hint: "  Nikon FG-20 camera  ",
      photos: [jpegPhoto, { ...jpegPhoto, fileName: "second.jpg" }],
      captureFlow: "stock_photos",
      conditionPreference: "used",
      stockPhotosEnabled: true,
      autoEnhance: true,
    });

    expect(item.status).toBe("analyzing");
    expect(item.processingStage).toBe("queued");
    expect(item.processingError).toBeNull();
    expect(item.title).toBe("Nikon FG-20 camera");
    expect(item.captureHint).toBe("Nikon FG-20 camera");
    expect(item.captureFlow).toBe("stock_photos");
    expect(item.conditionPreference).toBe("new");
    expect(item.stockPhotosEnabled).toBe(true);
    expect(item.autoEnhance).toBe(true);
    expect(item.publicToken).toBeTruthy();
    expect(item.sku.startsWith("FK-")).toBe(true);
    expect(item.createdAt).toBe(NOW.toISOString());

    const storedPhotos = await photos.listByItem(USER, item.id);
    expect(storedPhotos).toHaveLength(2);
    expect(storedPhotos.map((photo) => photo.role)).toEqual(["original", "original"]);
    expect(storedPhotos.map((photo) => photo.sortOrder)).toEqual([0, 1]);
    expect(storedPhotos.map((photo) => photo.fileName)).toEqual([
      "camera.jpg",
      "second.jpg",
    ]);
    expect(await inventory.get(USER, item.id)).toMatchObject({
      status: "analyzing",
      processingStage: "queued",
      captureFlow: "stock_photos",
      conditionPreference: "new",
      stockPhotosEnabled: true,
    });
  });

  it("disables stock photos for photo_only and preserves an explicit condition preference", async () => {
    const deps = { inventory, photos, now: () => NOW };
    const { item } = await createPendingCapture(deps, {
      userId: USER,
      hint: "Vintage lamp",
      photos: [jpegPhoto],
      captureFlow: "photo_only",
      conditionPreference: "used",
      stockPhotosEnabled: true,
      autoEnhance: false,
    });

    expect(item.captureFlow).toBe("photo_only");
    expect(item.conditionPreference).toBe("used");
    expect(item.stockPhotosEnabled).toBe(false);
    expect(item.autoEnhance).toBe(false);
  });

  it("validates the number of photos before creating an item", async () => {
    const deps = { inventory, photos, now: () => NOW };
    await expect(
      createPendingCapture(deps, {
        userId: USER,
        hint: "Nothing",
        photos: [],
        captureFlow: "photo_only",
        conditionPreference: "auto",
        stockPhotosEnabled: false,
        autoEnhance: true,
      }),
    ).rejects.toThrow("Add at least one photo");
    await expect(
      createPendingCapture(deps, {
        userId: USER,
        hint: "Too many",
        photos: Array.from({ length: 13 }, (_, index) => ({
          ...jpegPhoto,
          fileName: `${index}.jpg`,
        })),
        captureFlow: "photo_only",
        conditionPreference: "auto",
        stockPhotosEnabled: false,
        autoEnhance: true,
      }),
    ).rejects.toThrow("up to 12 photos");
    expect(await inventory.list(USER)).toEqual([]);
  });

  it("rolls back the item and photos when photo persistence fails", async () => {
    const originalSave = photos.save.bind(photos);
    let saveAttempts = 0;
    vi.spyOn(photos, "save").mockImplementation(async (userId, photo, blob) => {
      saveAttempts += 1;
      if (saveAttempts === 2) throw new Error("Photo storage upload failed");
      return originalSave(userId, photo, blob);
    });
    const deleteByItem = vi.spyOn(photos, "deleteByItem");

    const failure = createPendingCapture(
      { inventory, photos, now: () => NOW },
      {
        userId: USER,
        hint: "Nikon camera",
        photos: [jpegPhoto, { ...jpegPhoto, fileName: "second.jpg" }],
        captureFlow: "photo_only",
        conditionPreference: "auto",
        stockPhotosEnabled: false,
        autoEnhance: true,
      },
    );
    await expect(failure).rejects.toThrow("Could not save the item's photos");
    await expect(failure).rejects.toThrow("rolled back");

    expect(saveAttempts).toBe(2);
    expect(deleteByItem).toHaveBeenCalledTimes(1);
    expect(await inventory.list(USER)).toEqual([]);
    expect(photos.count()).toBe(0);
  });
});
