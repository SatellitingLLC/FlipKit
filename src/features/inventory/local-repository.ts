import type { FlipKitDexie } from "@/lib/db/dexie";
import { generateSku, newId } from "@/lib/ids";
import type {
  InventoryCreateInput,
  InventoryItem,
  InventoryRepository,
  InventoryUpdate,
} from "./types";

export class LocalInventoryRepository implements InventoryRepository {
  constructor(private readonly db: FlipKitDexie) {}

  async list(userId: string): Promise<InventoryItem[]> {
    const items = await this.db.items.where("userId").equals(userId).toArray();
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(userId: string, id: string): Promise<InventoryItem | null> {
    const item = await this.db.items.get(id);
    if (!item || item.userId !== userId) return null;
    return item;
  }

  async create(input: InventoryCreateInput): Promise<InventoryItem> {
    const now = new Date().toISOString();
    const id = input.id ?? newId();
    const existing = await this.db.items.get(id);
    if (existing) {
      throw new Error(`An item with id ${id} already exists.`);
    }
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
    await this.db.items.add(item);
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
    await this.db.items.put(updated);
    return updated;
  }

  async delete(userId: string, id: string): Promise<void> {
    const existing = await this.get(userId, id);
    if (!existing) return;
    await this.db.transaction(
      "rw",
      this.db.items,
      this.db.photos,
      this.db.photoBlobs,
      async () => {
        const photos = await this.db.photos.where("itemId").equals(id).toArray();
        await this.db.photoBlobs.bulkDelete(photos.map((photo) => photo.id));
        await this.db.photos.bulkDelete(photos.map((photo) => photo.id));
        await this.db.items.delete(id);
      },
    );
  }

  async clear(userId: string): Promise<void> {
    await this.db.transaction(
      "rw",
      this.db.items,
      this.db.photos,
      this.db.photoBlobs,
      async () => {
        const items = await this.db.items.where("userId").equals(userId).toArray();
        const photos = await this.db.photos.where("userId").equals(userId).toArray();
        await this.db.photoBlobs.bulkDelete(photos.map((photo) => photo.id));
        await this.db.photos.bulkDelete(photos.map((photo) => photo.id));
        await this.db.items.bulkDelete(items.map((item) => item.id));
      },
    );
  }
}
