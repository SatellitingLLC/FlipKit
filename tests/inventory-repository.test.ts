import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";
import type { InventoryItem } from "@/features/inventory/types";
import { SupabasePhotoRepository } from "@/features/photos/supabase-repository";
import {
  inventoryItemSchema,
  itemDetailsPatchSchema,
  manualInventoryStatusSchema,
} from "@/lib/schemas";
import { buildSampleItem, SAMPLE_ITEM_IDS } from "./helpers/sample-item";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const cameraSeed = {
  key: "camera" as const,
  id: SAMPLE_ITEM_IDS.camera,
  slug: "camera",
  hint: "Nikon camera",
  costBasisCents: 6500,
  status: "ready" as const,
  daysAgo: 1,
};

type DbRow = Record<string, unknown>;

type Filter =
  | { type: "eq"; column: string; value: unknown }
  | { type: "in"; column: string; values: unknown[] }
  | { type: "not"; column: string; operator: string; value: unknown }
  | { type: "lt"; column: string; value: unknown };

type QueryCall = {
  op: string;
  table: string;
  payload?: DbRow;
  filters: Filter[];
  terminal?: string;
};

function toDbRow(item: InventoryItem): DbRow {
  return Object.fromEntries(
    Object.entries(item).map(([key, value]) => [
      key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      value,
    ]),
  );
}

function sampleRow(overrides: DbRow = {}): DbRow {
  return { ...toDbRow(buildSampleItem(cameraSeed, "user-1", NOW)), ...overrides };
}

function matchesFilter(row: DbRow, filter: Filter): boolean {
  const value = row[filter.column];
  if (filter.type === "eq") return value === filter.value;
  if (filter.type === "in") return filter.values.includes(value);
  if (filter.type === "lt") {
    return value !== null && value !== undefined && String(value) < String(filter.value);
  }
  if (filter.operator === "is" && filter.value === null) {
    return value !== null && value !== undefined;
  }
  throw new Error(`Unsupported not filter: ${filter.operator}`);
}

function makeInventoryClient(
  options: { rows?: DbRow[]; updateError?: { message: string } | null } = {},
) {
  const rows = new Map<string, DbRow>();
  for (const row of options.rows ?? []) rows.set(String(row.id), { ...row });
  const calls: QueryCall[] = [];

  function execute(call: QueryCall, terminal?: string) {
    const found = () =>
      [...rows.values()].filter((row) =>
        call.filters.every((filter) => matchesFilter(row, filter)),
      );

    if (call.op === "select") {
      const matches = found();
      if (terminal === "maybeSingle") return { data: matches[0] ?? null, error: null };
      if (terminal === "single") {
        return matches[0]
          ? { data: matches[0], error: null }
          : { data: null, error: { message: "Expected one row." } };
      }
      return { data: matches, error: null };
    }

    if (call.op === "insert") {
      const row = { ...(call.payload ?? {}) };
      rows.set(String(row.id), row);
      return { data: row, error: null };
    }

    if (call.op === "update") {
      if (options.updateError) return { data: null, error: options.updateError };
      const matches = found();
      if (terminal === "maybeSingle" && matches.length === 0) {
        return { data: null, error: null };
      }
      if (terminal === "single" && matches.length !== 1) {
        return { data: null, error: { message: "Expected one row to update." } };
      }
      const updated = matches.map((row) => {
        const next = { ...row, ...(call.payload ?? {}) };
        rows.set(String(next.id), next);
        return next;
      });
      const data = terminal ? (updated[0] ?? null) : updated;
      return { data, error: null };
    }

    throw new Error(`Unsupported operation ${call.op}`);
  }

  const client = {
    from(table: string) {
      const call: QueryCall = { op: "", table, filters: [] };
      calls.push(call);
      const builder = {
        select() {
          if (!call.op) call.op = "select";
          return builder;
        },
        insert(payload: DbRow) {
          call.op = "insert";
          call.payload = payload;
          return builder;
        },
        update(payload: DbRow) {
          call.op = "update";
          call.payload = payload;
          return builder;
        },
        eq(column: string, value: unknown) {
          call.filters.push({ type: "eq", column, value });
          return builder;
        },
        in(column: string, values: unknown[]) {
          call.filters.push({ type: "in", column, values });
          return builder;
        },
        not(column: string, operator: string, value: unknown) {
          call.filters.push({ type: "not", column, operator, value });
          return builder;
        },
        lt(column: string, value: unknown) {
          call.filters.push({ type: "lt", column, value });
          return builder;
        },
        maybeSingle() {
          call.terminal = "maybeSingle";
          return Promise.resolve(execute(call, "maybeSingle"));
        },
        single() {
          call.terminal = "single";
          return Promise.resolve(execute(call, "single"));
        },
        then(
          onFulfilled?: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) {
          return Promise.resolve(execute(call)).then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
    storage: {
      from() {
        throw new Error("Storage must not be touched in inventory repository tests.");
      },
    },
  } as unknown as SupabaseClient;
  return { client, calls, rows };
}

describe("SupabaseInventoryRepository capture/processing fields", () => {
  it("maps capture-flow, processing, warnings, and public-token columns from rows", async () => {
    const row = sampleRow({
      capture_flow: "stock_photos",
      condition_preference: "new",
      stock_photos_enabled: true,
      auto_enhance: false,
      capture_hint: "Nikon FG-20 with lens",
      processing_stage: "enhancing",
      processing_error: "Partial enhancement failure",
      processing_warnings: ["Enhancement failed for photo 2", 42, "Stock photo skipped"],
      public_token: SAMPLE_ITEM_IDS.camera,
    });
    const repo = new SupabaseInventoryRepository(
      makeInventoryClient({ rows: [row] }).client,
    );
    const item = await repo.get("user-1", SAMPLE_ITEM_IDS.camera);
    expect(item).toMatchObject({
      id: SAMPLE_ITEM_IDS.camera,
      captureFlow: "stock_photos",
      conditionPreference: "new",
      stockPhotosEnabled: true,
      autoEnhance: false,
      captureHint: "Nikon FG-20 with lens",
      processingStage: "enhancing",
      processingError: "Partial enhancement failure",
      processingWarnings: ["Enhancement failed for photo 2", "Stock photo skipped"],
      publicToken: SAMPLE_ITEM_IDS.camera,
    });
  });

  it("defaults processing_warnings and generates a UUID public token on create", async () => {
    const { client, calls } = makeInventoryClient();
    const repo = new SupabaseInventoryRepository(client);
    const item = await repo.create({
      id: SAMPLE_ITEM_IDS.camera,
      userId: "user-1",
      title: "Nikon FG-20",
    });
    expect(item.processingWarnings).toEqual([]);
    expect(item.publicToken).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(calls.find((call) => call.op === "insert")?.payload).toMatchObject({
      processing_warnings: [],
      public_token: item.publicToken,
      capture_flow: "photo_only",
      condition_preference: "auto",
      stock_photos_enabled: false,
      auto_enhance: true,
      capture_hint: "",
      processing_stage: null,
      processing_error: null,
    });
  });

  it("persists explicit processingWarnings on create and update", async () => {
    const { client } = makeInventoryClient();
    const repo = new SupabaseInventoryRepository(client);
    const created = await repo.create({
      id: SAMPLE_ITEM_IDS.camera,
      userId: "user-1",
      title: "Nikon FG-20",
      processingWarnings: ["Stock photo provider unavailable"],
    });
    expect(created.processingWarnings).toEqual(["Stock photo provider unavailable"]);
    const updated = await repo.update("user-1", SAMPLE_ITEM_IDS.camera, {
      processingWarnings: ["Enhancement skipped"],
    });
    expect(updated.processingWarnings).toEqual(["Enhancement skipped"]);
  });
});

describe("SupabaseInventoryRepository atomic capture claim", () => {
  const queuedRow = () =>
    sampleRow({
      status: "analyzing",
      processing_stage: "queued",
      processing_error: null,
      updated_at: "2026-12-18T12:00:00.000Z",
    });

  it("claims a queued analyzing item with a conditional partial update", async () => {
    const { client, calls } = makeInventoryClient({ rows: [queuedRow()] });
    const repo = new SupabaseInventoryRepository(client);
    const claimed = await repo.claimCaptureProcessing("user-1", SAMPLE_ITEM_IDS.camera, {
      stages: ["queued", "starting"],
      nextStage: "enhancing",
      staleBeforeIso: "2026-12-18T11:00:00.000Z",
    });
    expect(claimed).toMatchObject({
      id: SAMPLE_ITEM_IDS.camera,
      status: "analyzing",
      processingStage: "enhancing",
    });
    expect(calls).toHaveLength(1);
    expect(Object.keys(calls[0]?.payload ?? {}).sort()).toEqual([
      "processing_stage",
      "updated_at",
    ]);
    expect(calls[0]).toMatchObject({
      op: "update",
      payload: {
        processing_stage: "enhancing",
        updated_at: expect.any(String),
      },
      filters: [
        { type: "eq", column: "user_id", value: "user-1" },
        { type: "eq", column: "id", value: SAMPLE_ITEM_IDS.camera },
        { type: "eq", column: "status", value: "analyzing" },
        { type: "in", column: "processing_stage", values: ["queued", "starting"] },
      ],
    });
  });

  it("returns null for a non-analyzing item or an unqueued stage without calling stale reclaim", async () => {
    const rows = [
      { ...queuedRow(), status: "ready" },
      { ...queuedRow(), processing_stage: "enhancing" },
    ];
    for (const row of rows) {
      const { client, calls } = makeInventoryClient({ rows: [row] });
      const repo = new SupabaseInventoryRepository(client);
      const claimed = await repo.claimCaptureProcessing(
        "user-1",
        SAMPLE_ITEM_IDS.camera,
        { stages: ["queued", "starting"], nextStage: "enhancing" },
      );
      expect(claimed).toBeNull();
      expect(calls).toHaveLength(1);
    }
  });

  it("reclaims a stale analyzing item whose stage is not null on the second conditional update", async () => {
    const staleRow = {
      ...queuedRow(),
      processing_stage: "starting",
      updated_at: "2026-12-18T10:00:00.000Z",
    };
    const { client, calls } = makeInventoryClient({ rows: [staleRow] });
    const repo = new SupabaseInventoryRepository(client);
    const claimed = await repo.claimCaptureProcessing("user-1", SAMPLE_ITEM_IDS.camera, {
      stages: ["queued"],
      nextStage: "enhancing",
      staleBeforeIso: "2026-12-18T11:00:00.000Z",
    });
    expect(claimed).toMatchObject({
      status: "analyzing",
      processingStage: "enhancing",
    });
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.op === "update")).toBe(true);
    expect(calls[1]?.filters).toEqual([
      { type: "eq", column: "user_id", value: "user-1" },
      { type: "eq", column: "id", value: SAMPLE_ITEM_IDS.camera },
      { type: "eq", column: "status", value: "analyzing" },
      { type: "not", column: "processing_stage", operator: "is", value: null },
      { type: "lt", column: "updated_at", value: "2026-12-18T11:00:00.000Z" },
    ]);
  });

  it("does not reclaim a stale analyzing item whose processing_stage is null", async () => {
    const staleNullStage = {
      ...queuedRow(),
      processing_stage: null,
      updated_at: "2026-12-18T10:00:00.000Z",
    };
    const { client, calls } = makeInventoryClient({ rows: [staleNullStage] });
    const repo = new SupabaseInventoryRepository(client);
    const claimed = await repo.claimCaptureProcessing("user-1", SAMPLE_ITEM_IDS.camera, {
      stages: ["queued"],
      nextStage: "enhancing",
      staleBeforeIso: "2026-12-18T11:00:00.000Z",
    });
    expect(claimed).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("throws when Supabase returns an error for the claim update", async () => {
    const { client } = makeInventoryClient({
      rows: [queuedRow()],
      updateError: { message: "claim update failed" },
    });
    const repo = new SupabaseInventoryRepository(client);
    await expect(
      repo.claimCaptureProcessing("user-1", SAMPLE_ITEM_IDS.camera, {
        stages: ["queued"],
        nextStage: "enhancing",
      }),
    ).rejects.toThrow("claim update failed");
  });
});

describe("inventory schema processing and manual status hardening", () => {
  const item = buildSampleItem(cameraSeed, "user-1", NOW);

  it("defaults processingWarnings and enforces capture/public-token schema bounds", () => {
    expect(
      inventoryItemSchema.parse({ ...item, processingWarnings: undefined })
        .processingWarnings,
    ).toEqual([]);
    for (const patch of [
      { processingWarnings: ["x".repeat(1001)] },
      {
        processingWarnings: Array.from({ length: 21 }, (_, index) => `w${index}`),
      },
      { processingWarnings: [42] },
      { captureHint: "x".repeat(241) },
      { processingStage: "x".repeat(41) },
      { processingError: "x".repeat(1001) },
      { publicToken: "not-a-uuid" },
    ]) {
      expect(inventoryItemSchema.safeParse({ ...item, ...patch }).success).toBe(false);
    }
    expect(inventoryItemSchema.safeParse({ ...item, status: "analyzing" }).success).toBe(
      true,
    );
    const { publicToken: _removed, ...withoutToken } = item;
    expect(inventoryItemSchema.safeParse(withoutToken).success).toBe(false);
  });

  it("prevents manual item edits from setting status to analyzing", () => {
    const patch = {
      title: "Nikon FG-20",
      brand: "Nikon",
      model: "FG-20",
      category: "Cameras",
      description: "Clean camera.",
      conditionGrade: "good" as const,
      conditionScore: 7,
      conditionSummary: "Good condition.",
      conditionNotes: "",
      defects: [],
      costBasisCents: 6500,
      status: "analyzing" as const,
    };
    expect(itemDetailsPatchSchema.safeParse(patch).success).toBe(false);
    expect(itemDetailsPatchSchema.safeParse({ ...patch, status: "ready" }).success).toBe(
      true,
    );
    expect(manualInventoryStatusSchema.safeParse("analyzing").success).toBe(false);
    expect(manualInventoryStatusSchema.safeParse("archived").success).toBe(true);
  });
});

describe("SupabasePhotoRepository parent cleanup scoping", () => {
  it("filters enhanced children by parent_id, item_id, and user_id before deletion", async () => {
    const calls: string[] = [];
    const photoRow = {
      id: "photo-1",
      item_id: "item-1",
      user_id: "user-1",
      parent_id: null,
      role: "original",
      file_name: "photo-1.jpg",
      sort_order: 0,
      storage_path: "user-1/item-1/photo-1.jpg",
      created_at: "2026-12-18T12:00:00.000Z",
    };
    const chain = (kind: "photo" | "children" | "delete", filters: string[] = []) =>
      ({
        eq(column: string, value: string) {
          return chain(kind, [...filters, `${column}=${value}`]);
        },
        maybeSingle() {
          calls.push(`photo:${filters.join("&")}`);
          return Promise.resolve({ data: photoRow, error: null });
        },
        then(
          onFulfilled?: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) {
          calls.push(`${kind}:${filters.join("&")}`);
          const result =
            kind === "children"
              ? {
                  data: [{ storage_path: "user-1/item-1/photo-1-enhanced.jpg" }],
                  error: null,
                }
              : { error: null };
          return Promise.resolve(result).then(onFulfilled, onRejected);
        },
      }) as unknown as Record<string, unknown>;

    const client = {
      from(table: string) {
        if (table !== "photos") throw new Error(`Unexpected table ${table}`);
        return {
          select(columns: string) {
            return chain(columns === "*" ? "photo" : "children");
          },
          delete() {
            return chain("delete");
          },
        };
      },
      storage: {
        from() {
          return {
            async remove(paths: string[]) {
              calls.push(`remove:${paths.join(",")}`);
              return { data: [], error: null };
            },
          };
        },
      },
    } as unknown as SupabaseClient;

    const repo = new SupabasePhotoRepository(client);
    await repo.delete("user-1", "photo-1");
    expect(calls).toEqual([
      "photo:id=photo-1&user_id=user-1",
      "children:parent_id=photo-1&item_id=item-1&user_id=user-1",
      "remove:user-1/item-1/photo-1.jpg,user-1/item-1/photo-1-enhanced.jpg",
      "delete:id=photo-1&user_id=user-1",
    ]);
  });
});
