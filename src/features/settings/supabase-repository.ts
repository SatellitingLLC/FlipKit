import type { SupabaseClient } from "@supabase/supabase-js";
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
    const stored = (data?.settings ?? null) as Partial<AppSettings> | null;
    return stored ? { ...defaultSettings, ...stored } : { ...defaultSettings };
  }

  async update(userId: string, patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.get(userId);
    const next: AppSettings = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
      defaultMarketplace: "ebay",
      currency: "USD",
    };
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
