export type AppSettings = {
  displayName: string;
  storeName: string;
  location: string;
  originZip: string;
  handlingTimeDays: number;
  defaultMarketplace: "ebay";
  acceptOffers: boolean;
  currency: "USD";
  updatedAt: string;
};

export const defaultSettings: AppSettings = {
  displayName: "",
  storeName: "",
  location: "",
  originZip: "",
  handlingTimeDays: 2,
  defaultMarketplace: "ebay",
  acceptOffers: true,
  currency: "USD",
  updatedAt: "1970-01-01T00:00:00.000Z",
};

export interface SettingsRepository {
  get(userId: string): Promise<AppSettings>;
  update(userId: string, patch: Partial<AppSettings>): Promise<AppSettings>;
  reset(userId: string): Promise<AppSettings>;
}
