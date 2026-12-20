import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";

type Mode = "select-photos" | "delete-items";

function makeCleanupClient(options: {
  paths?: string[];
  removeError?: { message: string } | null;
}) {
  const calls: string[] = [];
  function builder(mode: Mode, table: string, filters: Record<string, string>) {
    const run = async () => {
      calls.push(
        `${mode}:${table}?${Object.entries(filters)
          .map(([k, v]) => `${k}=${v}`)
          .join("&")}`,
      );
      if (mode === "select-photos") {
        return {
          data: (options.paths ?? []).map((storage_path) => ({ storage_path })),
          error: null,
        };
      }
      return { data: null, error: null };
    };
    return {
      eq(column: string, value: string) {
        filters[column] = value;
        return builder(mode, table, filters);
      },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return run().then(resolve, reject);
      },
    };
  }
  const client = {
    from(table: string) {
      if (table === "photos") {
        return {
          select() {
            return builder("select-photos", table, {});
          },
        };
      }
      if (table === "items") {
        return {
          delete() {
            return builder("delete-items", table, {});
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    storage: {
      from(bucket: string) {
        return {
          async remove(paths: string[]) {
            calls.push(`remove:${bucket}:${paths.join(",")}`);
            return { data: [], error: options.removeError ?? null };
          },
        };
      },
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe("Supabase inventory Storage cleanup", () => {
  it("removes item Storage objects before deleting the item row", async () => {
    const { client, calls } = makeCleanupClient({
      paths: ["user-1/item-1/photo-1.jpg", "user-1/item-1/photo-2.jpg"],
    });
    const repo = new SupabaseInventoryRepository(client);
    await repo.delete("user-1", "item-1");
    expect(calls).toEqual([
      "select-photos:photos?user_id=user-1&item_id=item-1",
      "remove:item-photos:user-1/item-1/photo-1.jpg,user-1/item-1/photo-2.jpg",
      "delete-items:items?id=item-1&user_id=user-1",
    ]);
  });

  it("does not delete rows when Storage removal fails", async () => {
    const { client, calls } = makeCleanupClient({
      paths: ["user-1/item-1/photo-1.jpg"],
      removeError: { message: "storage unavailable" },
    });
    const repo = new SupabaseInventoryRepository(client);
    await expect(repo.delete("user-1", "item-1")).rejects.toThrow("storage unavailable");
    expect(calls.some((call) => call.startsWith("delete-items"))).toBe(false);
  });

  it("clear() removes all user Storage objects before bulk deleting inventory rows", async () => {
    const { client, calls } = makeCleanupClient({
      paths: ["user-1/item-1/a.jpg", "user-1/item-2/b.jpg"],
    });
    const repo = new SupabaseInventoryRepository(client);
    await repo.clear("user-1");
    expect(calls).toEqual([
      "select-photos:photos?user_id=user-1",
      "remove:item-photos:user-1/item-1/a.jpg,user-1/item-2/b.jpg",
      "delete-items:items?user_id=user-1",
    ]);
  });
});
