import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { eraseAccountData, removeStorageObjectsVerified } from "@/server/account";

type FakeOptions = {
  paths?: string[];
  remainingAfterRemove?: string[];
  removeError?: { message: string } | null;
  deleteErrorTable?: string;
  authDeleteError?: { message: string } | null;
};

function makeFakeClient(options: FakeOptions = {}) {
  const calls: string[] = [];
  const paths = options.paths ?? [
    "user-1/item-1/photo-1.jpg",
    "user-1/item-1/photo-2.jpg",
  ];
  const supabase = {
    from(table: string) {
      return {
        select(_columns: string) {
          return {
            async eq(column: string, value: unknown) {
              calls.push(`select:${table}:${column}=${String(value)}`);
              return {
                data:
                  table === "photos"
                    ? paths.map((storage_path) => ({ storage_path }))
                    : [],
                error: null,
              };
            },
          };
        },
        delete() {
          return {
            async eq(column: string, value: unknown) {
              calls.push(`delete:${table}:${column}=${String(value)}`);
              return {
                error:
                  options.deleteErrorTable === table
                    ? { message: "database delete failed" }
                    : null,
              };
            },
          };
        },
      };
    },
    storage: {
      from(bucket: string) {
        return {
          async remove(batch: string[]) {
            calls.push(`remove:${bucket}:${batch.join(",")}`);
            return { data: [], error: options.removeError ?? null };
          },
          async list(folder: string) {
            calls.push(`list:${bucket}:${folder}`);
            return {
              data: (options.remainingAfterRemove ?? []).map((name) => ({ name })),
              error: null,
            };
          },
        };
      },
    },
  } as unknown as SupabaseClient;

  const admin = {
    auth: {
      admin: {
        async deleteUser(userId: string) {
          calls.push(`auth.deleteUser:${userId}`);
          return { data: {}, error: options.authDeleteError ?? null };
        },
      },
    },
  } as unknown as SupabaseClient;

  return { supabase, admin, calls };
}

describe("account erasure service", () => {
  it("removes and verifies Storage blobs first, then rows, then auth user", async () => {
    const { supabase, admin, calls } = makeFakeClient();
    const result = await eraseAccountData({
      supabase,
      admin,
      user: { id: "user-1" },
    });
    expect(result).toEqual({
      storageObjectsRemoved: 2,
      rowsDeleted: {
        photos: true,
        items: true,
        settings: true,
        ebayConnections: true,
      },
      authUserDeleted: true,
    });
    expect(calls).toEqual([
      "select:photos:user_id=user-1",
      "remove:item-photos:user-1/item-1/photo-1.jpg,user-1/item-1/photo-2.jpg",
      "list:item-photos:user-1/item-1",
      "delete:photos:user_id=user-1",
      "delete:items:user_id=user-1",
      "delete:app_settings:user_id=user-1",
      "delete:ebay_connections:user_id=user-1",
      "auth.deleteUser:user-1",
    ]);
    expect(calls.every((call) => !call.includes("user-2"))).toBe(true);
  });

  it("aborts before deleting rows when Storage cleanup fails", async () => {
    const { supabase, admin, calls } = makeFakeClient({
      removeError: { message: "storage down" },
    });
    await expect(
      eraseAccountData({ supabase, admin, user: { id: "user-1" } }),
    ).rejects.toMatchObject({ code: "ACCOUNT_STORAGE_CLEANUP_FAILED", status: 502 });
    expect(calls.some((call) => call.startsWith("delete:"))).toBe(false);
    expect(calls.some((call) => call.startsWith("auth.deleteUser"))).toBe(false);
  });

  it("aborts before deleting rows when Storage removal cannot be verified", async () => {
    const { supabase, admin, calls } = makeFakeClient({
      remainingAfterRemove: ["photo-2.jpg"],
    });
    await expect(
      eraseAccountData({ supabase, admin, user: { id: "user-1" } }),
    ).rejects.toMatchObject({ code: "ACCOUNT_STORAGE_VERIFY_FAILED", status: 502 });
    expect(calls.filter((call) => call.startsWith("delete:"))).toEqual([]);
    expect(calls.some((call) => call.startsWith("auth.deleteUser"))).toBe(false);
  });

  it("stops before auth deletion if database row cleanup fails", async () => {
    const { supabase, admin, calls } = makeFakeClient({
      deleteErrorTable: "items",
    });
    await expect(
      eraseAccountData({ supabase, admin, user: { id: "user-1" } }),
    ).rejects.toMatchObject({ code: "ACCOUNT_ROWS_DELETE_FAILED", status: 502 });
    expect(calls.some((call) => call.startsWith("auth.deleteUser"))).toBe(false);
    expect(calls.some((call) => call === "delete:app_settings:user_id=user-1")).toBe(
      false,
    );
  });

  it("stops before auth deletion if eBay connection cleanup fails", async () => {
    const { supabase, admin, calls } = makeFakeClient({
      deleteErrorTable: "ebay_connections",
    });
    await expect(
      eraseAccountData({ supabase, admin, user: { id: "user-1" } }),
    ).rejects.toMatchObject({ code: "ACCOUNT_ROWS_DELETE_FAILED", status: 502 });
    expect(calls).toContain("delete:ebay_connections:user_id=user-1");
    expect(calls.some((call) => call.startsWith("auth.deleteUser"))).toBe(false);
  });

  it("surfaces auth user deletion failures after data cleanup", async () => {
    const { supabase, admin, calls } = makeFakeClient({
      authDeleteError: { message: "admin failure" },
    });
    await expect(
      eraseAccountData({ supabase, admin, user: { id: "user-1" } }),
    ).rejects.toMatchObject({ code: "ACCOUNT_AUTH_DELETE_FAILED", status: 502 });
    expect(calls.at(-1)).toBe("auth.deleteUser:user-1");
  });

  it("handles accounts with no photo objects without calling Storage remove", async () => {
    const { supabase, admin, calls } = makeFakeClient({ paths: [] });
    const removed = await removeStorageObjectsVerified(supabase, []);
    expect(removed).toBe(0);
    await eraseAccountData({ supabase, admin, user: { id: "user-1" } });
    expect(calls.some((call) => call.startsWith("remove:"))).toBe(false);
    expect(calls.filter((call) => call.startsWith("delete:")).length).toBe(4);
  });
});
