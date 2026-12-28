import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type {
  AiAnalysis,
  AiAnalysisProvider,
  AnalysisInput,
} from "@/features/analysis/types";
import { createPendingCapture } from "@/features/capture/capture-service";
import type {
  StockPhotoCandidate,
  StockPhotoProvider,
  StockPhotoRequest,
} from "@/features/capture/stock-photos";
import type {
  ClaimCaptureProcessingInput,
  InventoryCreateInput,
  InventoryItem,
  InventoryRepository,
  InventoryUpdate,
} from "@/features/inventory/types";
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
import { RateLimitError } from "@/lib/errors";
import { generateSku, newId } from "@/lib/ids";
import {
  processPendingCapture,
  type ProcessCaptureDeps,
} from "@/server/capture/process-capture";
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
}

let inventory: InMemoryInventoryRepository;
let photos: InMemoryPhotoRepository;
let jpegBytes: Buffer;

beforeAll(async () => {
  jpegBytes = await sharp({
    create: {
      width: 16,
      height: 16,
      channels: 3,
      background: { r: 120, g: 80, b: 40 },
    },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
});

beforeEach(() => {
  inventory = new InMemoryInventoryRepository();
  photos = new InMemoryPhotoRepository();
});

function jpegPhoto(fileName = "camera.jpg") {
  return {
    blob: new Blob([new Uint8Array(jpegBytes)], { type: "image/jpeg" }),
    fileName,
  };
}

function listingStub(): ListingGenerationProvider & {
  generate: ReturnType<typeof vi.fn>;
} {
  const generate = vi.fn(async (item: ListingGenerationInput): Promise<ListingDraft> => {
    const timestamp = NOW.toISOString();
    return {
      source: "opencode",
      generatedAt: timestamp,
      updatedAt: timestamp,
      title: item.title.slice(0, 80),
      description: item.description || "Description",
      categoryPath: item.category,
      categoryId: "",
      conditionGrade: item.conditionGrade,
      conditionDescription: item.conditionSummary.slice(0, 1000),
      priceCents: item.listingPriceCents ?? 1999,
      currency: "USD",
      quantity: 1,
      itemSpecifics: [],
      keywords: [],
      shippingStrategy: "buyer_pays",
      shippingCostCents: 0,
      returns: "30-day returns accepted.",
      package: {
        type: "box",
        label: "Box",
        lengthIn: 1,
        widthIn: 1,
        heightIn: 1,
        weightOz: 1,
      },
      status: "ready",
      disclaimer: null,
    };
  });
  return { id: "test-listing", label: "Test listing writer", generate };
}

function makeDeps(overrides: Partial<ProcessCaptureDeps> = {}): ProcessCaptureDeps {
  return {
    inventory,
    photos,
    ai: liveAnalysisProvider(),
    research: liveResearchProvider(),
    listing: listingStub(),
    enhancePhoto: vi.fn(async () => ({
      data: Buffer.from("enhanced-bytes"),
      width: 10,
      height: 10,
      sizeBytes: 14,
      inputFormat: "jpeg",
    })),
    now: () => NOW,
    ...overrides,
  };
}

async function seedPending(
  input: Partial<Parameters<typeof createPendingCapture>[1]> = {},
): Promise<InventoryItem> {
  const { item } = await createPendingCapture(
    { inventory, photos, now: () => NOW },
    {
      userId: USER,
      hint: "Nikon FG-20 camera",
      photos: [jpegPhoto()],
      captureFlow: "photo_only",
      conditionPreference: "auto",
      stockPhotosEnabled: false,
      autoEnhance: false,
      ...input,
    },
  );
  return item;
}

async function seedRawPending(
  input: { photoCount: number; autoEnhance?: boolean } = { photoCount: 1 },
): Promise<InventoryItem> {
  const item = await inventory.create({
    userId: USER,
    title: "Seeded capture",
    hint: "Seeded capture",
    status: "analyzing",
    captureFlow: "photo_only",
    conditionPreference: "auto",
    stockPhotosEnabled: false,
    autoEnhance: input.autoEnhance ?? false,
    captureHint: "Seeded capture",
    processingStage: "queued",
    processingError: null,
  });
  for (let index = 0; index < input.photoCount; index += 1) {
    await photos.save(
      USER,
      {
        itemId: item.id,
        parentId: null,
        role: "original",
        fileName: `seed-${index + 1}.jpg`,
        sortOrder: index,
        storagePath: null,
      },
      jpegPhoto().blob,
    );
  }
  return item;
}

describe("processPendingCapture", () => {
  it("forces stock_photos flow items to new condition and normalizes the listing", async () => {
    const analyze = vi.fn(async (_input: AnalysisInput) => makeLiveAnalysis());
    const item = await seedPending({
      captureFlow: "stock_photos",
      conditionPreference: "auto",
      stockPhotosEnabled: false,
      autoEnhance: false,
    });

    const result = await processPendingCapture(
      makeDeps({ ai: liveAnalysisProvider(analyze) }),
      { userId: USER, itemId: item.id },
    );

    expect(result.processed).toBe(true);
    expect(result.item?.status).toBe("ready");
    expect(result.item?.processingStage).toBeNull();
    expect(result.item?.processingError).toBeNull();
    expect(result.item?.conditionGrade).toBe("new");
    expect(result.item?.conditionScore).toBe(10);
    expect(result.item?.defects).toEqual([]);
    expect(result.item?.aiAnalysis?.condition.grade).toBe("new");
    expect(result.item?.aiAnalysis?.condition.summary).not.toContain("product photos");
    expect(result.item?.listing?.conditionGrade).toBe("new");
    expect(result.item?.listing?.conditionDescription).toBe("New in box condition.");

    const aiInput = analyze.mock.calls[0]![0];
    const originals = (await photos.listByItem(USER, item.id)).filter(
      (photo) => photo.role === "original",
    );
    expect(aiInput.hint).toBe("Nikon FG-20 camera");
    expect(aiInput.photoCount).toBe(1);
    expect(aiInput.photoIds).toEqual(originals.map((photo) => photo.id));
    expect(aiInput.images).toHaveLength(1);
    expect(aiInput.images[0]?.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
  });

  it("uses photo_only new-condition copy without claiming new in box", async () => {
    const item = await seedPending({
      captureFlow: "photo_only",
      conditionPreference: "new",
      autoEnhance: false,
    });

    const result = await processPendingCapture(makeDeps(), {
      userId: USER,
      itemId: item.id,
    });

    expect(result.processed).toBe(true);
    expect(result.item?.conditionGrade).toBe("new");
    expect(result.item?.aiAnalysis?.condition.summary).toBe(
      "New condition as selected during capture.",
    );
    expect(result.item?.listing?.conditionGrade).toBe("new");
    expect(result.item?.listing?.conditionDescription).toBe(
      "New condition as selected during capture.",
    );
  });

  it("loads seller photo data URLs server-side for the AI provider and excludes stock photos", async () => {
    const analyze = vi.fn(async (input: AnalysisInput) => {
      if (input.images.length === 0) throw new Error("Analysis received no image data.");
      return makeLiveAnalysis();
    });
    const stockPhotos: StockPhotoProvider = {
      id: "test-stock",
      label: "Test stock photos",
      fetchStockPhotos: vi.fn(async () => [
        {
          blob: new Blob(["stock-bytes"], { type: "image/jpeg" }),
          fileName: "stock-1.jpg",
          sourceUrl: "https://example.test/stock-1.jpg",
        },
      ]),
    };
    const item = await seedPending({
      photos: [jpegPhoto("one.jpg"), jpegPhoto("two.jpg")],
      captureFlow: "stock_photos",
      conditionPreference: "auto",
      stockPhotosEnabled: true,
      autoEnhance: false,
    });

    const result = await processPendingCapture(
      makeDeps({ ai: liveAnalysisProvider(analyze), stockPhotos }),
      { userId: USER, itemId: item.id },
    );

    expect(result.processed).toBe(true);
    expect(analyze).toHaveBeenCalledTimes(1);
    const aiInput = analyze.mock.calls[0]![0];
    expect(aiInput.images).toHaveLength(2);
    for (const image of aiInput.images) {
      expect(image.mimeType).toBe("image/jpeg");
      expect(image.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
    }
    expect(aiInput.photoCount).toBe(2);
    const originals = (await photos.listByItem(USER, item.id)).filter(
      (photo) => photo.role === "original",
    );
    expect(aiInput.photoIds).toEqual(originals.map((photo) => photo.id));
    expect(stockPhotos.fetchStockPhotos).toHaveBeenCalledTimes(1);
    const stored = await photos.listByItem(USER, item.id);
    expect(stored.filter((photo) => photo.role === "stock")).toHaveLength(1);
  });

  it("honors the explicit used preference for photo_only and leaves auto alone", async () => {
    const newAnalysis: AiAnalysis = makeLiveAnalysis({
      condition: {
        ...makeLiveAnalysis().condition,
        grade: "new",
        score: 10,
      },
    });
    const usedItem = await seedPending({
      captureFlow: "photo_only",
      conditionPreference: "used",
    });
    const usedResult = await processPendingCapture(
      makeDeps({ ai: liveAnalysisProvider(async () => newAnalysis) }),
      { userId: USER, itemId: usedItem.id },
    );

    expect(usedResult.processed).toBe(true);
    expect(usedResult.item?.conditionGrade).toBe("good");
    expect(usedResult.item?.conditionScore).toBe(7);
    expect(usedResult.item?.listing?.conditionGrade).toBe("good");

    const autoItem = await seedPending({
      captureFlow: "photo_only",
      conditionPreference: "auto",
    });
    const autoResult = await processPendingCapture(makeDeps(), {
      userId: USER,
      itemId: autoItem.id,
    });

    expect(autoResult.processed).toBe(true);
    expect(autoResult.item?.conditionGrade).toBe("good");
    expect(autoResult.item?.conditionScore).toBe(7);
  });

  it("adds stock photos first, reorders seller photos and enhanced copies, and caps at 10 total", async () => {
    const analyze = vi.fn(async (_input: AnalysisInput) => makeLiveAnalysis());
    const fetchStockPhotos = vi.fn(
      async (request: StockPhotoRequest): Promise<StockPhotoCandidate[]> => {
        expect(request.query).toBe("Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens");
        expect(request.limit).toBe(6);
        return Array.from({ length: 8 }, (_, index) => ({
          blob: new Blob([`stock-${index + 1}`], { type: "image/jpeg" }),
          fileName: `stock-${index + 1}.jpg`,
          sourceUrl: `https://example.test/${index + 1}.jpg`,
        }));
      },
    );
    const stockPhotos: StockPhotoProvider = {
      id: "test-stock",
      label: "Test stock photos",
      fetchStockPhotos,
    };
    const item = await seedPending({
      hint: "Nikon FG-20 camera",
      photos: [
        jpegPhoto("one.jpg"),
        jpegPhoto("two.jpg"),
        jpegPhoto("three.jpg"),
        jpegPhoto("four.jpg"),
      ],
      captureFlow: "stock_photos",
      conditionPreference: "auto",
      stockPhotosEnabled: true,
      autoEnhance: true,
    });

    const enhancePhoto = vi.fn(async () => ({
      data: Buffer.from("enhanced-bytes"),
      width: 10,
      height: 10,
      sizeBytes: 14,
      inputFormat: "jpeg",
    }));
    const result = await processPendingCapture(
      makeDeps({
        ai: liveAnalysisProvider(analyze),
        stockPhotos,
        enhancePhoto,
      }),
      { userId: USER, itemId: item.id },
    );

    expect(result.processed).toBe(true);
    expect(result.item?.status).toBe("ready");
    expect(enhancePhoto).toHaveBeenCalledTimes(4);
    expect(fetchStockPhotos).toHaveBeenCalledTimes(1);

    const stored = await photos.listByItem(USER, item.id);
    const stock = stored.filter((photo) => photo.role === "stock");
    const originals = stored.filter((photo) => photo.role === "original");
    const enhanced = stored.filter((photo) => photo.role === "enhanced");

    expect(stock).toHaveLength(6);
    expect(originals).toHaveLength(4);
    expect(enhanced).toHaveLength(4);
    expect(stock.length + originals.length).toBe(10);
    expect(stock.map((photo) => photo.sortOrder)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(stock.map((photo) => photo.fileName)).toEqual([
      "stock-1.jpg",
      "stock-2.jpg",
      "stock-3.jpg",
      "stock-4.jpg",
      "stock-5.jpg",
      "stock-6.jpg",
    ]);
    expect(stock.every((photo) => photo.parentId === null)).toBe(true);
    expect(originals.map((photo) => photo.sortOrder)).toEqual([6, 7, 8, 9]);
    expect(originals.map((photo) => photo.fileName)).toEqual([
      "one.jpg",
      "two.jpg",
      "three.jpg",
      "four.jpg",
    ]);
    const originalSortById = new Map(
      originals.map((photo) => [photo.id, photo.sortOrder]),
    );
    expect(enhanced).toHaveLength(4);
    for (const copy of enhanced) {
      expect(copy.parentId).toBeTruthy();
      expect(copy.sortOrder).toBe(originalSortById.get(copy.parentId!));
      expect(copy.fileName.endsWith("-enhanced.jpg")).toBe(true);
    }

    const aiInput = analyze.mock.calls[0]![0];
    expect(aiInput.photoCount).toBe(4);
    expect(aiInput.photoIds).toEqual(originals.map((photo) => photo.id));
  });

  it("keeps the item locked as analyzing until research and listing finish", async () => {
    const item = await seedPending({ autoEnhance: false });
    let statusDuringResearch: string | null = null;
    let statusDuringListing: string | null = null;
    const research = liveResearchProvider(async () => {
      statusDuringResearch = (await inventory.get(USER, item.id))?.status ?? null;
      return makeLiveResearch();
    });
    const baseListing = listingStub();
    const listWithStatusCheck: ListingGenerationProvider = {
      id: baseListing.id,
      label: baseListing.label,
      generate: async (input) => {
        statusDuringListing = (await inventory.get(USER, item.id))?.status ?? null;
        return baseListing.generate(input);
      },
    };

    const result = await processPendingCapture(
      makeDeps({ research, listing: listWithStatusCheck }),
      { userId: USER, itemId: item.id },
    );

    expect(statusDuringResearch).toBe("analyzing");
    expect(statusDuringListing).toBe("analyzing");
    expect(result.processed).toBe(true);
    expect(result.item?.status).toBe("ready");
  });

  it("records a warning and still completes when stock photo fetching fails", async () => {
    const stockPhotos: StockPhotoProvider = {
      id: "failing-stock",
      label: "Failing stock photos",
      fetchStockPhotos: vi.fn(async () => {
        throw new Error("eBay product photo search failed (429)");
      }),
    };
    const item = await seedPending({
      captureFlow: "stock_photos",
      conditionPreference: "auto",
      stockPhotosEnabled: true,
      autoEnhance: false,
    });

    const result = await processPendingCapture(makeDeps({ stockPhotos }), {
      userId: USER,
      itemId: item.id,
    });

    expect(result.processed).toBe(true);
    expect(result.item?.status).toBe("ready");
    expect(result.item?.processingError).toBeNull();
    expect(result.warnings.join(" ")).toContain("eBay product photo search failed (429)");
    const storedItem = await inventory.get(USER, item.id);
    expect(storedItem?.status).toBe("ready");
    expect(storedItem?.processingStage).toBeNull();
    expect(storedItem?.processingError).toBeNull();
    expect(storedItem?.processingWarnings.join(" ")).toContain(
      "eBay product photo search failed (429)",
    );
    const stored = await photos.listByItem(USER, item.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.role).toBe("original");
  });

  it("persists a warning when stock photos are requested but the provider is unavailable", async () => {
    const item = await seedPending({
      captureFlow: "stock_photos",
      conditionPreference: "auto",
      stockPhotosEnabled: true,
      autoEnhance: false,
    });

    const result = await processPendingCapture(makeDeps(), {
      userId: USER,
      itemId: item.id,
    });

    expect(result.processed).toBe(true);
    const stored = await inventory.get(USER, item.id);
    expect(stored?.status).toBe("ready");
    expect(stored?.processingWarnings.join(" ")).toContain(
      "Stock photos are unavailable",
    );
    expect(stored?.processingWarnings.join(" ")).toContain("Seller photos were kept");
    expect((await photos.listByItem(USER, item.id)).map((photo) => photo.role)).toEqual([
      "original",
    ]);
  });

  it("persists warnings, clears old errors, and truncates long warnings", async () => {
    const item = await seedPending({ autoEnhance: true });
    await inventory.update(USER, item.id, {
      processingError: "Old processing failure",
      processingWarnings: ["Old warning"],
    });
    const longMessage = "W".repeat(1500);
    const enhancePhoto = vi.fn(async () => {
      throw new Error(longMessage);
    });

    const result = await processPendingCapture(makeDeps({ enhancePhoto }), {
      userId: USER,
      itemId: item.id,
    });

    expect(result.processed).toBe(true);
    const stored = await inventory.get(USER, item.id);
    expect(stored?.status).toBe("ready");
    expect(stored?.processingStage).toBeNull();
    expect(stored?.processingError).toBeNull();
    expect(stored?.processingWarnings.join(" ")).toContain("could not be enhanced");
    expect(stored?.processingWarnings.join(" ")).not.toContain("Old warning");
    expect(stored?.processingWarnings.length).toBeLessThanOrEqual(20);
    for (const warning of stored?.processingWarnings ?? []) {
      expect(warning.length).toBeLessThanOrEqual(1000);
    }
  });

  it("rejects too many or zero seller photos before enhancement or AI work", async () => {
    const analyze = vi.fn(async () => makeLiveAnalysis());
    const enhancePhoto = vi.fn(async () => ({
      data: Buffer.from("enhanced-bytes"),
      width: 10,
      height: 10,
      sizeBytes: 14,
      inputFormat: "jpeg",
    }));

    const tooMany = await seedRawPending({ photoCount: 13, autoEnhance: true });
    const tooManyResult = await processPendingCapture(
      makeDeps({ ai: liveAnalysisProvider(analyze), enhancePhoto }),
      { userId: USER, itemId: tooMany.id },
    );
    expect(tooManyResult.processed).toBe(false);
    expect(enhancePhoto).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    const tooManyStored = await inventory.get(USER, tooMany.id);
    expect(tooManyStored?.status).toBe("draft");
    expect(tooManyStored?.processingStage).toBeNull();
    expect(tooManyStored?.processingError).toContain("up to 12 photos");

    const empty = await seedRawPending({ photoCount: 0, autoEnhance: true });
    const emptyResult = await processPendingCapture(
      makeDeps({ ai: liveAnalysisProvider(analyze), enhancePhoto }),
      { userId: USER, itemId: empty.id },
    );
    expect(emptyResult.processed).toBe(false);
    expect(enhancePhoto).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    const emptyStored = await inventory.get(USER, empty.id);
    expect(emptyStored?.status).toBe("draft");
    expect(emptyStored?.processingStage).toBeNull();
    expect(emptyStored?.processingError).toContain("no seller photos");
  });

  it("claims a queued capture once so concurrent workers run AI only once", async () => {
    const analyze = vi.fn(async () => makeLiveAnalysis());
    const item = await seedPending({ autoEnhance: false });
    const deps = makeDeps({ ai: liveAnalysisProvider(analyze) });

    const results = await Promise.all([
      processPendingCapture(deps, { userId: USER, itemId: item.id }),
      processPendingCapture(deps, { userId: USER, itemId: item.id }),
    ]);

    expect(results.filter((result) => result.processed)).toHaveLength(1);
    expect(results.filter((result) => !result.processed)).toHaveLength(1);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it("does not downgrade a ready item when the final warning write fails", async () => {
    const item = await seedPending({ autoEnhance: false });
    const originalUpdate = inventory.update.bind(inventory);
    let failed = false;
    const updates: InventoryUpdate[] = [];
    vi.spyOn(inventory, "update").mockImplementation(async (userId, id, patch) => {
      updates.push(patch);
      if (
        !failed &&
        patch.processingWarnings &&
        patch.processingWarnings.length > 0 &&
        patch.processingError === null
      ) {
        failed = true;
        throw new Error("Transient final write failure");
      }
      return originalUpdate(userId, id, patch);
    });

    const result = await processPendingCapture(makeDeps(), {
      userId: USER,
      itemId: item.id,
    });

    expect(failed).toBe(true);
    expect(result.processed).toBe(false);
    const stored = await inventory.get(USER, item.id);
    expect(stored?.status).toBe("ready");
    expect(stored?.processingStage).toBeNull();
    expect(updates.some((patch) => patch.status === "draft")).toBe(false);
  });

  it("returns the item to draft with a safe processingError when processing fails", async () => {
    const failingAi: AiAnalysisProvider = {
      id: "failing",
      label: "Failing provider",
      analyze: vi.fn(async () => {
        throw new Error("Provider offline");
      }),
    };
    const item = await seedPending({ autoEnhance: false });

    const result = await processPendingCapture(makeDeps({ ai: failingAi }), {
      userId: USER,
      itemId: item.id,
    });

    expect(result.processed).toBe(false);
    const stored = await inventory.get(USER, item.id);
    expect(stored?.status).toBe("draft");
    expect(stored?.processingStage).toBeNull();
    expect(stored?.processingError).toBe("Provider offline");
  });

  it("truncates long processing errors to 1000 characters", async () => {
    const longMessage = "E".repeat(1500);
    const failingAi: AiAnalysisProvider = {
      id: "failing",
      label: "Failing provider",
      analyze: vi.fn(async () => {
        throw new Error(longMessage);
      }),
    };
    const item = await seedPending({ autoEnhance: false });

    await processPendingCapture(makeDeps({ ai: failingAi }), {
      userId: USER,
      itemId: item.id,
    });

    const stored = await inventory.get(USER, item.id);
    expect(stored?.processingError).toHaveLength(1000);
    expect(stored?.processingError).toBe("E".repeat(1000));
  });

  it("calls the rate-limit hook before each provider and skips ineligible items", async () => {
    const calls: string[] = [];
    const item = await seedPending({ autoEnhance: false });
    const result = await processPendingCapture(
      makeDeps({
        enforceRateLimit: async (kind) => {
          calls.push(kind);
        },
      }),
      { userId: USER, itemId: item.id },
    );

    expect(result.processed).toBe(true);
    expect(calls).toEqual(["analysis", "research", "listing"]);

    const ai = liveAnalysisProvider();
    const analyzeSpy = vi.spyOn(ai, "analyze");
    const skippedReady = await processPendingCapture(makeDeps({ ai }), {
      userId: USER,
      itemId: item.id,
    });
    expect(skippedReady.processed).toBe(false);
    expect(analyzeSpy).not.toHaveBeenCalled();

    const blocked = await seedPending({ autoEnhance: false });
    await inventory.update(USER, blocked.id, { processingStage: "enhancing" });
    const skippedStage = await processPendingCapture(makeDeps({ ai }), {
      userId: USER,
      itemId: blocked.id,
    });
    expect(skippedStage.processed).toBe(false);
    expect(analyzeSpy).not.toHaveBeenCalled();

    const missing = await processPendingCapture(makeDeps({ ai }), {
      userId: USER,
      itemId: "missing-item",
    });
    expect(missing.processed).toBe(false);
  });

  it("enforces the image-enhancement quota before each Sharp call", async () => {
    const calls: string[] = [];
    const enhancePhoto = vi.fn(async () => ({
      data: Buffer.from("enhanced-bytes"),
      width: 10,
      height: 10,
      sizeBytes: 14,
      inputFormat: "jpeg",
    }));
    const item = await seedPending({
      photos: [jpegPhoto("one.jpg"), jpegPhoto("two.jpg")],
      autoEnhance: true,
    });

    const result = await processPendingCapture(
      makeDeps({
        enhancePhoto,
        enforceRateLimit: async (kind) => {
          calls.push(kind);
        },
      }),
      { userId: USER, itemId: item.id },
    );

    expect(result.processed).toBe(true);
    expect(enhancePhoto).toHaveBeenCalledTimes(2);
    expect(calls).toEqual([
      "imageEnhance",
      "imageEnhance",
      "analysis",
      "research",
      "listing",
    ]);
  });

  it("skips Sharp enhancement with a persisted warning when the enhancement quota fails", async () => {
    const enhancePhoto = vi.fn(async () => ({
      data: Buffer.from("enhanced-bytes"),
      width: 10,
      height: 10,
      sizeBytes: 14,
      inputFormat: "jpeg",
    }));
    const item = await seedPending({ autoEnhance: true });

    const result = await processPendingCapture(
      makeDeps({
        enhancePhoto,
        enforceRateLimit: async (kind) => {
          if (kind === "imageEnhance") throw new RateLimitError(120);
        },
      }),
      { userId: USER, itemId: item.id },
    );

    expect(result.processed).toBe(true);
    expect(enhancePhoto).not.toHaveBeenCalled();
    const stored = await inventory.get(USER, item.id);
    expect(stored?.status).toBe("ready");
    expect(
      stored?.processingWarnings.some(
        (warning) =>
          warning.includes("could not be enhanced") &&
          warning.includes("Too many requests"),
      ),
    ).toBe(true);
    const storedPhotos = await photos.listByItem(USER, item.id);
    expect(storedPhotos).toHaveLength(1);
    expect(storedPhotos[0]?.role).toBe("original");
  });

  it("skips stock photo fetching with a persisted warning when the research quota fails", async () => {
    const fetchStockPhotos = vi.fn(async (): Promise<StockPhotoCandidate[]> => [
      {
        blob: new Blob(["stock-bytes"], { type: "image/jpeg" }),
        fileName: "stock-1.jpg",
        sourceUrl: "https://example.test/stock-1.jpg",
      },
    ]);
    const stockPhotos: StockPhotoProvider = {
      id: "test-stock",
      label: "Test stock photos",
      fetchStockPhotos,
    };
    const item = await seedPending({
      captureFlow: "stock_photos",
      conditionPreference: "auto",
      stockPhotosEnabled: true,
      autoEnhance: false,
    });

    const result = await processPendingCapture(
      makeDeps({
        stockPhotos,
        enforceRateLimit: async (kind) => {
          if (kind === "research") throw new RateLimitError(90);
        },
      }),
      { userId: USER, itemId: item.id },
    );

    expect(result.processed).toBe(true);
    expect(fetchStockPhotos).not.toHaveBeenCalled();
    const stored = await inventory.get(USER, item.id);
    expect(stored?.status).toBe("ready");
    expect(stored?.processingWarnings.join(" ")).toContain(
      "Stock photos could not be fetched",
    );
    expect(stored?.processingWarnings.join(" ")).toContain("Too many requests");
    const storedPhotos = await photos.listByItem(USER, item.id);
    expect(storedPhotos.map((photo) => photo.role)).toEqual(["original"]);
  });
});
