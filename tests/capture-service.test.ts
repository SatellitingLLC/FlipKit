import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiAnalysisProvider, AnalysisInput } from "@/features/analysis/types";
import {
  createPendingCapture,
  MAX_CAPTURE_HINT_LENGTH,
  type CapturePhotoInput,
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
const jpegPhoto: CapturePhotoInput = {
  blob: new Blob(["pending-image"], { type: "image/jpeg" }),
  fileName: "camera.jpg",
};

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

describe("runItemAnalysisPipeline", () => {
  it("keeps missing measurements and explicit fragile=false for live analysis with no shipping estimate", async () => {
    const created = await inventory.create({
      id: "missing-measurements-1",
      userId: USER,
      title: "Nikon FG-20 camera",
      hint: "Nikon FG-20 camera",
      status: "ready",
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
      },
    );
    expect(result.item.weightOz).toBeNull();
    expect(result.item.dimensions).toBeNull();
    expect(result.item.fragile).toBe(false);
    expect(result.item.shipping).toBeNull();
    expect(result.item.listing).toBeNull();
    expect(result.warnings.join(" ")).toMatch(
      /Shipping estimate skipped: Shipping measurements are missing/,
    );
    expect(result.item.aiAnalysis).not.toHaveProperty("demo");
    expect(result.item.research).not.toHaveProperty("demo");
  });

  it("passes persisted photo ids to the AI provider instead of base64 image data", async () => {
    const created = await inventory.create({
      id: "photo-ids-1",
      userId: USER,
      title: "Nikon FG-20 camera",
      hint: "Nikon FG-20 camera",
      status: "ready",
    });
    const photo = await photos.save(
      USER,
      {
        itemId: created.id,
        parentId: null,
        role: "original",
        fileName: "camera.jpg",
        sortOrder: 0,
        storagePath: null,
      },
      jpegPhoto.blob,
    );
    const analyze = vi.fn(async (_input: AnalysisInput) => makeLiveAnalysis());
    const ai: AiAnalysisProvider = {
      id: "opencode",
      label: "Preview AI",
      analyze,
    };
    const result = await runItemAnalysisPipeline(
      {
        inventory,
        ai,
        research: liveResearchProvider(),
        listing: liveListingStub(),
        now: () => NOW,
      },
      {
        item: created,
        hint: "Nikon FG-20 camera",
        photoCount: 1,
        photoIds: [photo.id],
      },
    );
    expect(result.item.status).toBe("ready");
    expect(analyze).toHaveBeenCalledTimes(1);
    const input = analyze.mock.calls[0]![0];
    expect(input.itemId).toBe(created.id);
    expect(input.photoIds).toEqual([photo.id]);
    expect(input.images).toEqual([]);
    expect(JSON.stringify(input)).not.toContain("base64");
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
});

describe("capture hint clamping", () => {
  it("clamps a 240-character hint to a <=200-character title while preserving the full hint", async () => {
    const hint = `${"Vintage camera note ".repeat(11)}Vintage camera note!`;
    expect(hint).toHaveLength(240);
    const createSpy = vi.spyOn(inventory, "create");
    const { item } = await createPendingCapture(
      { inventory, photos, now: () => NOW },
      {
        userId: USER,
        hint,
        photos: [jpegPhoto],
        captureFlow: "photo_only",
        conditionPreference: "auto",
        stockPhotosEnabled: false,
        autoEnhance: false,
      },
    );

    const createInput = createSpy.mock.calls[0]![0];
    expect(createInput.hint).toBe(hint);
    expect(createInput.title?.length).toBeGreaterThan(0);
    expect(createInput.title!.length).toBeLessThanOrEqual(200);
    expect(item.title.length).toBeLessThanOrEqual(200);
    expect(item.captureHint).toBe(hint);
    const stored = await inventory.get(USER, item.id);
    expect(stored?.title.length).toBeLessThanOrEqual(200);
  });

  it("clamps hints longer than 240 characters", async () => {
    const longHint = `  ${"Vintage camera note ".repeat(16)}  `;
    expect(longHint.trim().length).toBeGreaterThan(MAX_CAPTURE_HINT_LENGTH);
    const expected = longHint.trim().slice(0, MAX_CAPTURE_HINT_LENGTH);
    const createSpy = vi.spyOn(inventory, "create");
    const { item } = await createPendingCapture(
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
    expect(item.captureHint).toBe(expected);
    expect(item.captureHint.length).toBe(MAX_CAPTURE_HINT_LENGTH);
    expect(createSpy.mock.calls[0]![0].hint).toBe(expected);
    expect(createSpy.mock.calls[0]![0].title!.length).toBeLessThanOrEqual(200);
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
