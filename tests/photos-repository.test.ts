import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabasePhotoRepository } from "@/features/photos/supabase-repository";
import type { PhotoRecord } from "@/features/photos/types";

type CallLog = {
  uploads: string[];
  uploadOptions: unknown[];
  removes: string[][];
  lists: Array<{ folder: string; search: string | undefined }>;
  signed: string[];
  upserts: unknown[];
};

function makeSupabase(options: {
  existingObject?: boolean;
  metadataError?: { message: string } | null;
}): { client: SupabaseClient; calls: CallLog } {
  const calls: CallLog = {
    uploads: [],
    uploadOptions: [],
    removes: [],
    lists: [],
    signed: [],
    upserts: [],
  };
  const bucket = {
    async upload(path: string, _body?: unknown, uploadOptions?: unknown) {
      calls.uploads.push(path);
      calls.uploadOptions.push(uploadOptions ?? {});
      return { data: { path }, error: null };
    },
    async list(folder: string, listOptions?: { search?: string }) {
      calls.lists.push({ folder, search: listOptions?.search });
      return {
        data: options.existingObject ? [{ name: "photo-1.jpg" }] : [],
        error: null,
      };
    },
    async remove(paths: string[]) {
      calls.removes.push(paths);
      return { data: [], error: null };
    },
    async createSignedUrl(path: string) {
      calls.signed.push(path);
      return {
        data: { signedUrl: `https://signed.example/${path}?fresh=1` },
        error: null,
      };
    },
  };
  const photosTable = {
    upsert(row: unknown) {
      calls.upserts.push(row);
      return {
        select() {
          return {
            async single() {
              return {
                data: options.metadataError ? null : row,
                error: options.metadataError ?? null,
              };
            },
          };
        },
      };
    },
  };
  const client = {
    storage: { from: () => bucket },
    from: (table: string) => {
      if (table === "photos") return photosTable;
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

function photoRecord(overrides: Partial<PhotoRecord> = {}): PhotoRecord {
  return {
    id: "photo-1",
    itemId: "item-1",
    userId: "user-1",
    parentId: null,
    role: "original",
    fileName: "photo-1.jpg",
    sortOrder: 0,
    createdAt: "2026-12-18T12:00:00.000Z",
    storagePath: "user-1/item-1/photo-1.jpg",
    url: "https://signed.example/user-1/item-1/photo-1.jpg?expired=1",
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SupabasePhotoRepository signed URL handling", () => {
  it("refreshes an expired signed URL before reading the blob", async () => {
    const { client, calls } = makeSupabase({});
    const fetched: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        fetched.push(url);
        if (url.includes("expired=1")) return new Response("expired", { status: 403 });
        return new Response("fresh-bytes", { status: 200 });
      }),
    );

    const repo = new SupabasePhotoRepository(client);
    const blob = await repo.getBlob(photoRecord());
    expect(await blob?.text()).toBe("fresh-bytes");
    expect(fetched).toEqual([
      "https://signed.example/user-1/item-1/photo-1.jpg?expired=1",
      "https://signed.example/user-1/item-1/photo-1.jpg?fresh=1",
    ]);
    expect(calls.signed).toEqual(["user-1/item-1/photo-1.jpg"]);
  });

  it("signs a fresh URL directly when a record has no retained display URL", async () => {
    const { client, calls } = makeSupabase({});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("signed-only", { status: 200 })),
    );
    const repo = new SupabasePhotoRepository(client);
    const blob = await repo.getBlob(photoRecord({ url: null }));
    expect(await blob?.text()).toBe("signed-only");
    expect(calls.signed).toEqual(["user-1/item-1/photo-1.jpg"]);
  });
});

describe("SupabasePhotoRepository save cleanup", () => {
  const saveInput = {
    id: "photo-1",
    itemId: "item-1",
    parentId: null,
    role: "original" as const,
    fileName: "photo-1.jpg",
    sortOrder: 0,
    storagePath: null,
  };
  const blob = new Blob(["bytes"], { type: "image/jpeg" });

  it("removes a newly created object when metadata persistence fails", async () => {
    const { client, calls } = makeSupabase({
      existingObject: false,
      metadataError: { message: "metadata insert failed" },
    });
    const repo = new SupabasePhotoRepository(client);
    await expect(repo.save("user-1", saveInput, blob)).rejects.toThrow(
      "metadata insert failed",
    );
    expect(calls.uploads).toEqual(["user-1/item-1/photo-1.jpg"]);
    expect(calls.removes).toEqual([["user-1/item-1/photo-1.jpg"]]);
  });

  it("keeps an existing object when metadata persistence fails on an update", async () => {
    const { client, calls } = makeSupabase({
      existingObject: true,
      metadataError: { message: "metadata update failed" },
    });
    const repo = new SupabasePhotoRepository(client);
    await expect(repo.save("user-1", saveInput, blob)).rejects.toThrow(
      "metadata update failed",
    );
    expect(calls.uploads).toEqual(["user-1/item-1/photo-1.jpg"]);
    expect(calls.lists).toEqual([{ folder: "user-1/item-1", search: "photo-1.jpg" }]);
    expect(calls.removes).toEqual([]);
  });

  it("persists an opaque generated filename instead of the original upload filename", async () => {
    const { client, calls } = makeSupabase({});
    const repo = new SupabasePhotoRepository(client);
    const saved = await repo.save(
      "user-1",
      { ...saveInput, fileName: "vacation-original-private-name.jpg" },
      blob,
    );
    expect(saved.fileName).toBe("photo-1.jpg");
    expect(saved.storagePath).toBe("user-1/item-1/photo-1.jpg");
    expect(JSON.stringify(calls.upserts)).not.toContain("vacation-original");
    expect(calls.upserts[0]).toMatchObject({
      file_name: "photo-1.jpg",
      storage_path: "user-1/item-1/photo-1.jpg",
    });
    expect(calls.uploadOptions[0]).toMatchObject({
      contentType: "image/jpeg",
      upsert: true,
    });
    const row = calls.upserts[0] as Record<string, unknown>;
    expect(row).not.toHaveProperty("mime_type");
    expect(row).not.toHaveProperty("width");
    expect(row).not.toHaveProperty("height");
    expect(row).not.toHaveProperty("size_bytes");
  });

  it("sniffs a blob with no declared type to derive storage extension and content type", async () => {
    const { client, calls } = makeSupabase({});
    const repo = new SupabasePhotoRepository(client);
    const pngBlob = new Blob(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
      { type: "" },
    );
    const saved = await repo.save("user-1", { ...saveInput, id: "photo-png" }, pngBlob);
    expect(saved.storagePath).toBe("user-1/item-1/photo-png.png");
    expect(calls.uploadOptions[0]).toMatchObject({ contentType: "image/png" });
  });
});

describe("SupabasePhotoRepository metadata-only sort order updates", () => {
  it("updates sort_order for the owning user without touching Storage objects", async () => {
    const calls: string[] = [];
    const row = {
      id: "photo-1",
      item_id: "item-1",
      user_id: "user-1",
      parent_id: null,
      role: "original",
      file_name: "photo-1.jpg",
      sort_order: -1,
      storage_path: "user-1/item-1/photo-1.jpg",
      created_at: "2026-12-18T12:00:00.000Z",
    };
    const client = {
      from(table: string) {
        if (table !== "photos") throw new Error(`Unexpected table ${table}`);
        return {
          update(patch: unknown) {
            calls.push(`update:${JSON.stringify(patch)}`);
            return {
              eq(column: string, value: unknown) {
                calls.push(`eq:${column}=${String(value)}`);
                return {
                  eq(nextColumn: string, nextValue: unknown) {
                    calls.push(`eq:${nextColumn}=${String(nextValue)}`);
                    return {
                      select() {
                        calls.push("select");
                        return {
                          async maybeSingle() {
                            calls.push("maybeSingle");
                            return { data: row, error: null };
                          },
                        };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
      storage: {
        from() {
          throw new Error("Storage must not be touched for metadata-only sort updates");
        },
      },
    } as unknown as SupabaseClient;

    const repo = new SupabasePhotoRepository(client);
    const updated = await repo.updateSortOrder("user-1", "photo-1", -1);
    expect(updated).toMatchObject({
      id: "photo-1",
      userId: "user-1",
      sortOrder: -1,
      storagePath: "user-1/item-1/photo-1.jpg",
    });
    expect(calls).toEqual([
      'update:{"sort_order":-1}',
      "eq:id=photo-1",
      "eq:user_id=user-1",
      "select",
      "maybeSingle",
    ]);
  });
});
