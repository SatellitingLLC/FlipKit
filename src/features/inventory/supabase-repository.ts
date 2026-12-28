import type { SupabaseClient } from "@supabase/supabase-js";
import { inventoryItemSchema } from "@/lib/schemas";
import { generateSku, newId } from "@/lib/ids";
import type {
  ClaimCaptureProcessingInput,
  InventoryCreateInput,
  InventoryItem,
  InventoryRepository,
  InventoryUpdate,
} from "./types";

type ItemRow = {
  id: string;
  user_id: string;
  sku: string;
  title: string;
  category: string;
  brand: string;
  model: string;
  description: string;
  status: string;
  condition_grade: string;
  condition_score: number;
  condition_summary: string | null;
  condition_notes: string | null;
  defects: unknown;
  cost_basis_cents: number;
  target_price_cents: number | null;
  listing_price_cents: number | null;
  currency: string;
  quantity: number;
  tags: unknown;
  location: string | null;
  acquisition_source: string | null;
  acquisition_date: string | null;
  weight_oz: number | string | null;
  dimensions: unknown;
  fragile: boolean;
  ai_analysis: unknown;
  research: unknown;
  pricing: unknown;
  shipping: unknown;
  listing: unknown;
  publication: unknown;
  capture_flow: string;
  condition_preference: string;
  stock_photos_enabled: boolean;
  auto_enhance: boolean;
  capture_hint: string | null;
  processing_stage: string | null;
  processing_error: string | null;
  processing_warnings: unknown;
  public_token: string;
  created_at: string;
  updated_at: string;
};

function asObject<T>(value: unknown): T | null {
  return value && typeof value === "object" ? (value as T) : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

function mapRow(row: ItemRow): InventoryItem {
  const candidate = {
    id: row.id,
    userId: row.user_id,
    sku: row.sku,
    title: row.title,
    category: row.category ?? "",
    brand: row.brand ?? "",
    model: row.model ?? "",
    description: row.description ?? "",
    status: row.status,
    conditionGrade: row.condition_grade,
    conditionScore: row.condition_score,
    conditionSummary: row.condition_summary ?? "",
    conditionNotes: row.condition_notes ?? "",
    defects: asStringArray(row.defects),
    costBasisCents: row.cost_basis_cents,
    targetPriceCents: row.target_price_cents,
    listingPriceCents: row.listing_price_cents,
    currency: row.currency,
    quantity: row.quantity,
    tags: asStringArray(row.tags),
    location: row.location ?? "",
    acquisitionSource: row.acquisition_source ?? "",
    acquisitionDate: row.acquisition_date,
    weightOz:
      row.weight_oz === null || row.weight_oz === undefined
        ? null
        : Number(row.weight_oz),
    dimensions: asObject(row.dimensions),
    fragile: row.fragile,
    aiAnalysis: asObject(row.ai_analysis),
    research: asObject(row.research),
    pricing: asObject(row.pricing),
    shipping: asObject(row.shipping),
    listing: asObject(row.listing),
    publication: asObject(row.publication),
    captureFlow: row.capture_flow,
    conditionPreference: row.condition_preference,
    stockPhotosEnabled: row.stock_photos_enabled,
    autoEnhance: row.auto_enhance,
    captureHint: row.capture_hint ?? "",
    processingStage: row.processing_stage,
    processingError: row.processing_error,
    processingWarnings: asStringArray(row.processing_warnings),
    publicToken: row.public_token,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  const parsed = inventoryItemSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new Error("A stored inventory item did not match the expected format.");
  }
  return parsed.data;
}

function toRow(item: InventoryItem): ItemRow {
  return {
    id: item.id,
    user_id: item.userId,
    sku: item.sku,
    title: item.title,
    category: item.category,
    brand: item.brand,
    model: item.model,
    description: item.description,
    status: item.status,
    condition_grade: item.conditionGrade,
    condition_score: item.conditionScore,
    condition_summary: item.conditionSummary,
    condition_notes: item.conditionNotes,
    defects: item.defects,
    cost_basis_cents: item.costBasisCents,
    target_price_cents: item.targetPriceCents,
    listing_price_cents: item.listingPriceCents,
    currency: item.currency,
    quantity: item.quantity,
    tags: item.tags,
    location: item.location,
    acquisition_source: item.acquisitionSource,
    acquisition_date: item.acquisitionDate,
    weight_oz: item.weightOz,
    dimensions: item.dimensions,
    fragile: item.fragile,
    ai_analysis: item.aiAnalysis,
    research: item.research,
    pricing: item.pricing,
    shipping: item.shipping,
    listing: item.listing,
    publication: item.publication,
    capture_flow: item.captureFlow,
    condition_preference: item.conditionPreference,
    stock_photos_enabled: item.stockPhotosEnabled,
    auto_enhance: item.autoEnhance,
    capture_hint: item.captureHint,
    processing_stage: item.processingStage,
    processing_error: item.processingError,
    processing_warnings: item.processingWarnings,
    public_token: item.publicToken,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  };
}

function throwIfError(
  error: { message?: string } | null,
  fallback: string,
): never | void {
  if (error) throw new Error(error.message || fallback);
}

/**
 * Supabase/Postgres adapter implementing the InventoryRepository domain interface.
 * Relies on row-level security policies keyed to auth.uid() for tenant isolation.
 */
export class SupabaseInventoryRepository implements InventoryRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async list(userId: string): Promise<InventoryItem[]> {
    const { data, error } = await this.supabase
      .from("items")
      .select("*")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false });
    throwIfError(error, "Could not load inventory.");
    return ((data ?? []) as ItemRow[]).map(mapRow);
  }

  async get(userId: string, id: string): Promise<InventoryItem | null> {
    const { data, error } = await this.supabase
      .from("items")
      .select("*")
      .eq("user_id", userId)
      .eq("id", id)
      .maybeSingle();
    throwIfError(error, "Could not load the item.");
    return data ? mapRow(data as ItemRow) : null;
  }

  async create(input: InventoryCreateInput): Promise<InventoryItem> {
    const now = new Date().toISOString();
    const id = input.id ?? newId();
    const rawTitle = input.title?.trim() || input.hint?.trim() || "Untitled item";
    const item: InventoryItem = inventoryItemSchema.parse({
      id,
      userId: input.userId,
      sku: input.sku ?? generateSku(id),
      title: rawTitle.slice(0, 200),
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
    });
    const { data, error } = await this.supabase
      .from("items")
      .insert(toRow(item))
      .select("*")
      .single();
    throwIfError(error, "Could not create the item.");
    return mapRow(data as ItemRow);
  }

  async update(
    userId: string,
    id: string,
    patch: InventoryUpdate,
  ): Promise<InventoryItem> {
    const existing = await this.get(userId, id);
    if (!existing) throw new Error("Inventory item not found.");
    const updated: InventoryItem = inventoryItemSchema.parse({
      ...existing,
      ...patch,
      id: existing.id,
      userId: existing.userId,
      sku: existing.sku,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    });
    const { data, error } = await this.supabase
      .from("items")
      .update(toRow(updated))
      .eq("id", id)
      .eq("user_id", userId)
      .select("*")
      .single();
    throwIfError(error, "Could not update the item.");
    return mapRow(data as ItemRow);
  }

  async claimCaptureProcessing(
    userId: string,
    itemId: string,
    input: ClaimCaptureProcessingInput,
  ): Promise<InventoryItem | null> {
    const nowIso = new Date().toISOString();
    const patch = { processing_stage: input.nextStage, updated_at: nowIso };

    if (input.stages.length > 0) {
      const { data, error } = await this.supabase
        .from("items")
        .update(patch)
        .eq("user_id", userId)
        .eq("id", itemId)
        .eq("status", "analyzing")
        .in("processing_stage", input.stages)
        .select("*")
        .maybeSingle();
      throwIfError(error, "Could not claim capture processing.");
      if (data) return mapRow(data as ItemRow);
    }

    if (!input.staleBeforeIso) return null;

    const { data, error } = await this.supabase
      .from("items")
      .update(patch)
      .eq("user_id", userId)
      .eq("id", itemId)
      .eq("status", "analyzing")
      .not("processing_stage", "is", null)
      .lt("updated_at", input.staleBeforeIso)
      .select("*")
      .maybeSingle();
    throwIfError(error, "Could not claim capture processing.");
    return data ? mapRow(data as ItemRow) : null;
  }

  private async removeStoredPhotoFiles(userId: string, itemId?: string): Promise<void> {
    let query = this.supabase.from("photos").select("storage_path").eq("user_id", userId);
    if (itemId) query = query.eq("item_id", itemId);
    const { data, error } = await query;
    throwIfError(error, "Could not load item photos for cleanup.");
    const paths = ((data ?? []) as Array<{ storage_path?: unknown }>)
      .map((row) => row.storage_path)
      .filter((path): path is string => typeof path === "string" && path.length > 0);
    for (let index = 0; index < paths.length; index += 100) {
      const batch = paths.slice(index, index + 100);
      const { error: removeError } = await this.supabase.storage
        .from("item-photos")
        .remove(batch);
      if (removeError) {
        throw new Error(removeError.message || "Could not remove photo files.");
      }
    }
  }

  async delete(userId: string, id: string): Promise<void> {
    // Remove Storage objects before deleting the row (which cascades photo metadata).
    await this.removeStoredPhotoFiles(userId, id);
    const { error } = await this.supabase
      .from("items")
      .delete()
      .eq("id", id)
      .eq("user_id", userId);
    throwIfError(error, "Could not delete the item.");
  }

  async clear(userId: string): Promise<void> {
    // Bulk deletion must not orphan Storage blobs.
    await this.removeStoredPhotoFiles(userId);
    const { error } = await this.supabase.from("items").delete().eq("user_id", userId);
    throwIfError(error, "Could not clear inventory.");
  }
}
