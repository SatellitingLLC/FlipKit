import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getAppMode, getEbayConfig, getPublicConfig } from "@/lib/config/server";

const ENV_KEYS = [
  "APP_MODE",
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_VISION_MODEL",
  "OPENAI_TEXT_MODEL",
  "AI_PROVIDER",
  "RESEARCH_PROVIDER",
  "LISTING_PROVIDER",
  "MARKETPLACE_PROVIDER",
  "EBAY_ENVIRONMENT",
  "EBAY_CLIENT_ID",
  "EBAY_CLIENT_SECRET",
  "EBAY_REFRESH_TOKEN",
  "EBAY_FULFILLMENT_POLICY_ID",
  "EBAY_PAYMENT_POLICY_ID",
  "EBAY_RETURN_POLICY_ID",
  "EBAY_MERCHANT_LOCATION_KEY",
  "EBAY_MARKETPLACE_ID",
] as const;

const saved = new Map<string, string | undefined>();

beforeAll(() => {
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
});

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function configureConnected(extra: Record<string, string> = {}) {
  process.env.APP_MODE = "connected";
  process.env.SUPABASE_URL = "https://demo-project.supabase.co";
  process.env.SUPABASE_ANON_KEY = "public-anon-key";
  process.env.OPENAI_API_KEY = "sk-test-secret-key";
  process.env.OPENAI_VISION_MODEL = "vision-test-model";
  process.env.OPENAI_TEXT_MODEL = "text-test-model";
  process.env.EBAY_CLIENT_ID = "client-id-value";
  process.env.EBAY_CLIENT_SECRET = "super-secret-client-secret";
  process.env.EBAY_REFRESH_TOKEN = "super-secret-refresh-token";
  process.env.EBAY_FULFILLMENT_POLICY_ID = "fulfillment-1";
  process.env.EBAY_PAYMENT_POLICY_ID = "payment-1";
  process.env.EBAY_RETURN_POLICY_ID = "return-1";
  process.env.EBAY_MERCHANT_LOCATION_KEY = "warehouse-1";
  Object.assign(process.env, extra);
}

describe("runtime public configuration", () => {
  it("defaults to local mode with demo providers and no Supabase details", () => {
    process.env.OPENAI_API_KEY = "ignored-in-local-mode";
    const config = getPublicConfig();
    expect(getAppMode()).toBe("local");
    expect(config.mode).toBe("local");
    expect(config.storage.kind).toBe("indexeddb");
    expect(config.storage.configured).toBe(true);
    expect(config.supabase).toBeNull();
    expect(config.providers.ai).toMatchObject({
      id: "demo",
      demo: true,
      configured: true,
    });
    expect(config.providers.research).toMatchObject({ id: "demo", demo: true });
    expect(config.providers.listing).toMatchObject({ id: "demo", demo: true });
    expect(config.providers.marketplace).toMatchObject({
      id: "demo",
      demo: true,
      configured: true,
    });
    expect(config.providers.imageEnhancement).toMatchObject({
      id: "sharp",
      demo: false,
      configured: true,
    });
    expect(config.features).toEqual({
      authRequired: false,
      localReset: true,
      sampleData: true,
    });
  });

  it("reports missing configuration in connected mode without pretending to be ready", () => {
    process.env.APP_MODE = "connected";
    const config = getPublicConfig();
    expect(config.mode).toBe("connected");
    expect(config.storage).toMatchObject({ kind: "supabase", configured: false });
    expect(config.supabase).toBeNull();
    expect(config.providers.ai).toMatchObject({
      id: "openai",
      demo: false,
      configured: false,
    });
    expect(config.providers.research).toMatchObject({
      id: "ebay_browse",
      demo: false,
      configured: false,
    });
    expect(config.providers.listing).toMatchObject({
      id: "openai",
      demo: false,
      configured: false,
    });
    expect(config.providers.marketplace).toMatchObject({
      id: "ebay",
      demo: false,
      configured: false,
    });
    expect(config.features).toEqual({
      authRequired: true,
      localReset: false,
      sampleData: false,
    });
    expect(getEbayConfig().publishConfigured).toBe(false);
  });

  it("defaults both OpenAI models to gpt-6-luna when overrides are unset", () => {
    process.env.APP_MODE = "connected";
    process.env.OPENAI_API_KEY = "sk-test-default-model";
    const config = getPublicConfig();
    expect(config.providers.ai.configured).toBe(true);
    expect(config.providers.listing.configured).toBe(true);
    expect(config.providers.ai.note).toContain("gpt-6-luna");
    expect(config.providers.listing.note).toContain("gpt-6-luna");
    expect(config.providers.ai.note).not.toContain("gpt-4.1-mini");
    expect(config.providers.listing.note).not.toContain("gpt-4.1-mini");
  });

  it("exposes provider status in connected mode without leaking any secret values", () => {
    configureConnected();
    const config = getPublicConfig();
    expect(config.storage.configured).toBe(true);
    expect(config.supabase).toEqual({
      url: "https://demo-project.supabase.co",
      anonKey: "public-anon-key",
    });
    expect(config.providers.ai.configured).toBe(true);
    expect(config.providers.ai.note).toContain("vision-test-model");
    expect(config.providers.listing.configured).toBe(true);
    expect(config.providers.research.configured).toBe(true);
    expect(config.providers.research.note).toContain("not sold comps");
    expect(config.providers.marketplace.configured).toBe(true);
    expect(config.providers.marketplace.note).toContain("production");
    expect(config.providers.marketplace.note).toContain("not verified");
    expect(config.features.authRequired).toBe(true);
    expect(config.features.localReset).toBe(false);

    const serialized = JSON.stringify(config);
    expect(serialized).not.toContain("sk-test-secret-key");
    expect(serialized).not.toContain("super-secret-client-secret");
    expect(serialized).not.toContain("super-secret-refresh-token");
    // The Supabase anon/publishable key is intentionally public browser configuration.
    expect(serialized).toContain("public-anon-key");
  });

  it("requires complete eBay Sell policies before marking live publishing configured", () => {
    configureConnected({ EBAY_RETURN_POLICY_ID: "" });
    const config = getPublicConfig();
    expect(config.providers.research.configured).toBe(true);
    expect(config.providers.marketplace.configured).toBe(false);
    expect(config.providers.marketplace.note).toContain("EBAY_RETURN_POLICY_ID");
  });

  it("supports explicit demo providers in connected mode and reflects sandbox environment", () => {
    configureConnected({
      EBAY_ENVIRONMENT: "sandbox",
      AI_PROVIDER: "demo",
      RESEARCH_PROVIDER: "demo",
      LISTING_PROVIDER: "demo",
      MARKETPLACE_PROVIDER: "demo",
    });
    const config = getPublicConfig();
    expect(config.mode).toBe("connected");
    expect(config.providers.ai).toMatchObject({
      id: "demo",
      demo: true,
      configured: true,
    });
    expect(config.providers.research).toMatchObject({ id: "demo", demo: true });
    expect(config.providers.listing).toMatchObject({ id: "demo", demo: true });
    expect(config.providers.marketplace).toMatchObject({ id: "demo", demo: true });
    delete process.env.MARKETPLACE_PROVIDER;
    const live = getPublicConfig();
    expect(live.providers.marketplace.note).toContain("sandbox");
  });
});
