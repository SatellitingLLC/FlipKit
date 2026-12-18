import type { FlipKitDexie } from "@/lib/db/dexie";
import { defaultSettings, type AppSettings, type SettingsRepository } from "./types";

export class LocalSettingsRepository implements SettingsRepository {
  constructor(private readonly db: FlipKitDexie) {}

  async get(userId: string): Promise<AppSettings> {
    const row = await this.db.settings.get(userId);
    return row ? { ...defaultSettings, ...row.settings } : { ...defaultSettings };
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
    await this.db.settings.put({ userId, settings: next });
    return next;
  }

  async reset(userId: string): Promise<AppSettings> {
    await this.db.settings.delete(userId);
    return { ...defaultSettings };
  }
}
