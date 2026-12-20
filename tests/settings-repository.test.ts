import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseSettingsRepository } from "@/features/settings/supabase-repository";
import { defaultSettings, type AppSettings } from "@/features/settings/types";
import { inventoryItemSchema } from "@/lib/schemas";
import { buildSampleItem, SAMPLE_ITEM_IDS } from "./helpers/sample-item";

function makeSettingsClient(initial: unknown = null) {
  let stored: unknown = initial;
  const upserts: unknown[] = [];
  const client = {
    from(table: string) {
      if (table !== "app_settings") throw new Error(`Unexpected table ${table}`);
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return {
                    data: stored === null ? null : { settings: stored },
                    error: null,
                  };
                },
              };
            },
          };
        },
        upsert(payload: unknown) {
          upserts.push(payload);
          stored = (payload as { settings: unknown }).settings;
          return Promise.resolve({ error: null });
        },
        delete() {
          return {
            eq() {
              stored = null;
              return Promise.resolve({ error: null });
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;
  return { client, upserts, getStored: () => stored };
}

describe("SupabaseSettingsRepository minimization and validation", () => {
  it("strips legacy unused fields and ignores out-of-range stored values", async () => {
    const legacy = {
      ...defaultSettings,
      displayName: "Jordan",
      storeName: "Northside Finds",
      location: "Shelf A",
      originZip: "33602",
      handlingTimeDays: 5,
      acceptOffers: false,
      unknownKey: "drop me",
    };
    const repo = new SupabaseSettingsRepository(makeSettingsClient(legacy).client);
    const settings = await repo.get("user-1");
    expect(settings).toEqual({
      displayName: "Jordan",
      storeName: "Northside Finds",
      defaultMarketplace: "ebay",
      currency: "USD",
      updatedAt: defaultSettings.updatedAt,
    });
    expect(settings).not.toHaveProperty("location");
    expect(settings).not.toHaveProperty("originZip");
    expect(settings).not.toHaveProperty("handlingTimeDays");
    expect(settings).not.toHaveProperty("acceptOffers");

    const invalidRepo = new SupabaseSettingsRepository(
      makeSettingsClient({ displayName: "x".repeat(81), acceptOffers: true }).client,
    );
    await expect(invalidRepo.get("user-1")).resolves.toEqual(defaultSettings);
  });

  it("validates patches and persists only minimized fields", async () => {
    const { client, upserts } = makeSettingsClient(null);
    const repo = new SupabaseSettingsRepository(client);
    const updated = await repo.update("user-1", {
      displayName: "  Jordan  ",
      storeName: " Northside Finds ",
    });
    expect(updated).toMatchObject({
      displayName: "Jordan",
      storeName: "Northside Finds",
      defaultMarketplace: "ebay",
      currency: "USD",
    });
    expect(updated.updatedAt).not.toBe(defaultSettings.updatedAt);
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({
      user_id: "user-1",
      settings: {
        displayName: "Jordan",
        storeName: "Northside Finds",
        defaultMarketplace: "ebay",
        currency: "USD",
      },
    });
    expect(JSON.stringify(upserts[0])).not.toMatch(
      /location|originZip|handlingTimeDays|acceptOffers/,
    );

    await expect(
      repo.update("user-1", {
        displayName: "x".repeat(81),
      }),
    ).rejects.toThrow();
    await expect(
      repo.update("user-1", {
        location: "Shelf A",
      } as unknown as Partial<AppSettings>),
    ).rejects.toThrow("Unrecognized key");
    expect(upserts).toHaveLength(1);
  });

  it("resets settings to defaults", async () => {
    const { client, getStored } = makeSettingsClient({ displayName: "Old" });
    const repo = new SupabaseSettingsRepository(client);
    await expect(repo.reset("user-1")).resolves.toEqual(defaultSettings);
    expect(getStored()).toBeNull();
  });
});

describe("inventory schema hardening", () => {
  const seed = {
    key: "camera" as const,
    id: SAMPLE_ITEM_IDS.camera,
    slug: "camera",
    hint: "Nikon camera",
    costBasisCents: 6500,
    status: "ready" as const,
    daysAgo: 1,
  };

  it("requires valid FlipKit SKU format and enforces title max 200", () => {
    const item = buildSampleItem(seed, "user-1", new Date("2026-12-18T12:00:00Z"));
    expect(inventoryItemSchema.safeParse(item).success).toBe(true);
    expect(inventoryItemSchema.safeParse({ ...item, sku: "BAD-SKU!" }).success).toBe(
      false,
    );
    expect(
      inventoryItemSchema.safeParse({ ...item, title: "x".repeat(201) }).success,
    ).toBe(false);
    expect(
      inventoryItemSchema.safeParse({ ...item, title: "x".repeat(200) }).success,
    ).toBe(true);
  });
});
