import type { SupabaseClient } from "@supabase/supabase-js";
import { settingsPatchSchema, settingsSchema } from "@/lib/schemas";
import { defaultSettings, type AppSettings, type SettingsRepository } from "./types";

export class SupabaseSettingsRepository implements SettingsRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async get(userId: string): Promise<AppSettings> {
    const { data, error } = await this.supabase
      .from("app_settings")
      .select("settings")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new Error(error.message || "Could not load settings.");
    const stored = data?.settings;
    if (!stored || typeof stored !== "object") return { ...defaultSettings };
    const raw = stored as Record<string, unknown>;
    const candidate: Record<string, unknown> = { ...defaultSettings };
    for (const key of [
      "displayName",
      "storeName",
      "defaultMarketplace",
      "currency",
      "updatedAt",
    ] as const) {
      if (Object.prototype.hasOwnProperty.call(raw, key)) candidate[key] = raw[key];
    }
    const parsed = settingsSchema.safeParse(candidate);
    return parsed.success ? parsed.data : { ...defaultSettings };
  }

  async update(userId: string, patch: Partial<AppSettings>): Promise<AppSettings> {
    const parsedPatch = settingsPatchSchema.safeParse(patch);
    if (!parsedPatch.success) {
      const issue = parsedPatch.error.issues[0];
      throw new Error(issue?.message ?? "Invalid settings update.");
    }
    const current = await this.get(userId);
    const next = settingsSchema.parse({
      ...current,
      ...parsedPatch.data,
      updatedAt: new Date().toISOString(),
      defaultMarketplace: "ebay",
      currency: "USD",
    });
    const { error } = await this.supabase.from("app_settings").upsert({
      user_id: userId,
      settings: next,
      updated_at: next.updatedAt,
    });
    if (error) throw new Error(error.message || "Could not save settings.");
    return next;
  }

  async reset(userId: string): Promise<AppSettings> {
    const { error } = await this.supabase
      .from("app_settings")
      .delete()
      .eq("user_id", userId);
    if (error) throw new Error(error.message || "Could not reset settings.");
    return { ...defaultSettings };
  }
}
