import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  defaultAiProviderForEnvironment,
  getAiGatewayConfig,
  getEbayConfig,
  getPublicConfig,
  parseAiProviderChoice,
  resolveAiProviderId,
} from "@/lib/config/server";

const ENV_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "AI_PROVIDER",
  "LISTING_PROVIDER",
  "OPENCODE_API_KEY",
  "OPENCODE_BASE_URL",
  "OPENCODE_MODEL",
  "OPENCODE_VISION_MODEL",
  "OPENCODE_TEXT_MODEL",
  "OPENCODE_SESSION_ID",
  "OPENROUTER_API_KEY",
  "OPENROUTER_BASE_URL",
  "OPENROUTER_MODEL",
  "OPENROUTER_VISION_MODEL",
  "OPENROUTER_TEXT_MODEL",
  "OPENROUTER_SITE_URL",
  "OPENROUTER_APP_NAME",
  // Legacy native-OpenAI variables must no longer configure AI.
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_VISION_MODEL",
  "OPENAI_TEXT_MODEL",
  "RESEARCH_PROVIDER",
  "MARKETPLACE_PROVIDER",
  "EBAY_ENVIRONMENT",
  "EBAY_CLIENT_ID",
  "EBAY_CLIENT_SECRET",
  "EBAY_REFRESH_TOKEN",
  "EBAY_FULFILLMENT_POLICY_ID",
  "EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID",
  "EBAY_PAYMENT_POLICY_ID",
  "EBAY_RETURN_POLICY_ID",
  "EBAY_MERCHANT_LOCATION_KEY",
  "EBAY_MARKETPLACE_ID",
  "EBAY_TRADING_COMPATIBILITY_LEVEL",
  "EBAY_SELLER_USER_IDS",
] as const;

const saved = new Map<string, string | undefined>();

beforeAll(() => {
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
});

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
  vi.stubEnv("NODE_ENV", "development");
});

afterEach(() => {
  vi.unstubAllEnvs();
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

function configureSupabase(baseUrl = "https://demo-project.supabase.co") {
  process.env.SUPABASE_URL = baseUrl;
  process.env.SUPABASE_ANON_KEY = "public-anon-key";
}

function configureEbay(extra: Record<string, string> = {}) {
  process.env.EBAY_CLIENT_ID = "client-id-value";
  process.env.EBAY_CLIENT_SECRET = "super-secret-client-secret";
  process.env.EBAY_REFRESH_TOKEN = "super-secret-refresh-token";
  process.env.EBAY_FULFILLMENT_POLICY_ID = "fulfillment-1";
  process.env.EBAY_PAYMENT_POLICY_ID = "payment-1";
  process.env.EBAY_RETURN_POLICY_ID = "return-1";
  process.env.EBAY_MERCHANT_LOCATION_KEY = "warehouse-1";
  process.env.EBAY_SELLER_USER_IDS = "seller-user-id";
  Object.assign(process.env, extra);
}

describe("deployed configuration and AI routing", () => {
  it("parses provider choices and maps legacy openai to environment-based auto", () => {
    expect(parseAiProviderChoice(undefined)).toBe("auto");
    expect(parseAiProviderChoice("auto")).toBe("auto");
    expect(parseAiProviderChoice("openai")).toBe("auto");
    expect(parseAiProviderChoice("opencode")).toBe("opencode");
    expect(parseAiProviderChoice("openrouter")).toBe("openrouter");
    expect(parseAiProviderChoice("demo")).toBe("demo");
    expect(defaultAiProviderForEnvironment("development")).toBe("opencode");
    expect(defaultAiProviderForEnvironment("test")).toBe("opencode");
    expect(defaultAiProviderForEnvironment("production")).toBe("openrouter");
  });

  it("always uses Supabase storage and reports missing credentials without silent demo fallback", () => {
    process.env.OPENAI_API_KEY = "legacy-openai-key-must-be-ignored";
    const config = getPublicConfig();
    expect(config.version).toBe("0.2.0");
    expect(config.storage).toMatchObject({ kind: "supabase", configured: false });
    expect(config.storage.note).toContain("SUPABASE_URL");
    expect(config.supabase).toBeNull();
    expect(config).not.toHaveProperty("mode");
    expect(config).not.toHaveProperty("features");
    expect(config.providers.ai).toMatchObject({
      id: "opencode",
      demo: false,
      configured: false,
    });
    expect(config.providers.ai.note).toContain("OPENCODE_API_KEY");
    expect(config.providers.ai.envVars).toContain("OPENCODE_API_KEY");
    expect(config.providers.listing).toMatchObject({
      id: "opencode",
      demo: false,
      configured: false,
    });
    expect(config.providers.research).toMatchObject({
      id: "ebay_browse",
      demo: false,
      configured: false,
    });
    expect(config.providers.marketplace).toMatchObject({
      id: "ebay",
      demo: false,
      configured: false,
    });
    expect(config.providers.imageEnhancement).toMatchObject({
      id: "sharp",
      demo: false,
      configured: true,
    });
  });

  it("reports configured Supabase storage and public connection details when env vars are set", () => {
    configureSupabase();
    const config = getPublicConfig();
    expect(config.storage).toMatchObject({ kind: "supabase", configured: true });
    expect(config.storage.note).toContain("row-level security");
    expect(config.supabase).toEqual({
      url: "https://demo-project.supabase.co",
      anonKey: "public-anon-key",
    });
  });

  it("uses OpenCode Console for non-production builds when OPENCODE_API_KEY exists", () => {
    process.env.OPENCODE_API_KEY = "oc_sk_local_secret_key";
    process.env.OPENCODE_MODEL = "gpt-6-luna";
    process.env.OPENCODE_SESSION_ID = "ses_test";
    const config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({
      id: "opencode",
      demo: false,
      configured: true,
    });
    expect(config.providers.ai.label).toContain("OpenCode Console");
    expect(config.providers.ai.note).toContain("https://opencode.ai/inference/openai/v1");
    expect(config.providers.ai.note).toContain("gpt-6-luna");
    expect(config.providers.ai.note).toContain("Development (non-production) route");
    expect(config.providers.listing).toMatchObject({ id: "opencode", configured: true });
    // eBay stays live-provider mode (unconfigured here) unless explicit demo is selected.
    expect(config.providers.marketplace).toMatchObject({
      id: "ebay",
      demo: false,
      configured: false,
    });

    const gateway = getAiGatewayConfig("opencode");
    expect(gateway).toMatchObject({
      provider: "opencode",
      baseUrl: "https://opencode.ai/inference/openai/v1",
      visionModel: "gpt-6-luna",
      textModel: "gpt-6-luna",
      keyEnvVar: "OPENCODE_API_KEY",
      role: "local",
      extraHeaders: { "x-opencode-session": "ses_test" },
    });
    expect(JSON.stringify(config)).not.toContain("oc_sk_local_secret_key");
  });

  it("uses OpenRouter for production builds and supports model/base/header overrides", () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.OPENROUTER_API_KEY = "sk-or-v1-production-secret";
    process.env.OPENROUTER_SITE_URL = "https://flipkit.example";
    process.env.OPENROUTER_APP_NAME = "FlipKit Production";
    process.env.OPENCODE_API_KEY = "oc_sk_local_should_be_ignored_in_auto";
    const config = getPublicConfig();
    expect(config.environment).toBe("production");
    expect(config.providers.ai).toMatchObject({
      id: "openrouter",
      demo: false,
      configured: true,
    });
    expect(config.providers.ai.label).toContain("OpenRouter");
    expect(config.providers.ai.note).toContain("https://openrouter.ai/api/v1");
    expect(config.providers.ai.note).toContain("openai/gpt-6-luna");
    expect(config.providers.ai.note).toContain("Production route");
    expect(config.providers.listing).toMatchObject({
      id: "openrouter",
      configured: true,
    });
    expect(getAiGatewayConfig("openrouter")).toMatchObject({
      provider: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      visionModel: "openai/gpt-6-luna",
      textModel: "openai/gpt-6-luna",
      keyEnvVar: "OPENROUTER_API_KEY",
      role: "production",
      extraHeaders: {
        "HTTP-Referer": "https://flipkit.example",
        "X-OpenRouter-Title": "FlipKit Production",
      },
    });
    const serialized = JSON.stringify(config);
    expect(serialized).not.toContain("sk-or-v1-production-secret");
    expect(serialized).not.toContain("oc_sk_local_should_be_ignored_in_auto");
  });

  it("does not silently fall back to demo in production when the OpenRouter key is missing", () => {
    vi.stubEnv("NODE_ENV", "production");
    configureSupabase();
    process.env.OPENCODE_API_KEY = "oc_sk_local_only";
    const config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({
      id: "openrouter",
      demo: false,
      configured: false,
    });
    expect(config.providers.ai.note).toContain("OPENROUTER_API_KEY");
    expect(config.providers.listing).toMatchObject({
      id: "openrouter",
      configured: false,
    });
    expect(resolveAiProviderId("analysis").provider).toBe("openrouter");
    expect(config.storage.configured).toBe(true);
    expect(config.supabase).toEqual({
      url: "https://demo-project.supabase.co",
      anonKey: "public-anon-key",
    });
  });

  it("supports explicit provider overrides, legacy openai aliases, and explicit demo mode", () => {
    vi.stubEnv("NODE_ENV", "production");
    configureSupabase();
    process.env.OPENCODE_API_KEY = "oc_sk_dev_route";
    process.env.AI_PROVIDER = "opencode";
    process.env.LISTING_PROVIDER = "openrouter";
    let config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({ id: "opencode", configured: true });
    expect(config.providers.listing).toMatchObject({
      id: "openrouter",
      configured: false,
    });
    expect(config.providers.listing.note).toContain("OPENROUTER_API_KEY");

    process.env.LISTING_PROVIDER = "openai"; // legacy alias -> auto -> openrouter in production
    config = getPublicConfig();
    expect(config.providers.listing).toMatchObject({
      id: "openrouter",
      configured: false,
    });

    vi.stubEnv("NODE_ENV", "development");
    process.env.AI_PROVIDER = "openai"; // legacy alias -> auto -> opencode in development
    config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({ id: "opencode", configured: true });

    process.env.AI_PROVIDER = "demo";
    process.env.LISTING_PROVIDER = "demo";
    config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({
      id: "demo",
      demo: true,
      configured: true,
    });
    expect(config.providers.listing).toMatchObject({
      id: "demo",
      demo: true,
      configured: true,
    });
    expect(resolveAiProviderId("analysis")).toMatchObject({
      provider: "demo",
      explicit: true,
    });
    expect(resolveAiProviderId("analysis")).not.toHaveProperty("fallbackToDemo");
  });

  it("uses the OpenCode model for both roles when only OPENCODE_MODEL is set", () => {
    process.env.OPENCODE_API_KEY = "oc_sk_shared_model";
    process.env.OPENCODE_MODEL = "deepseek-v4.1-flash";
    const gateway = getAiGatewayConfig("opencode");
    expect(gateway?.visionModel).toBe("deepseek-v4.1-flash");
    expect(gateway?.textModel).toBe("deepseek-v4.1-flash");
    process.env.OPENCODE_VISION_MODEL = "qwen3.8-omni-flash";
    expect(getAiGatewayConfig("opencode")?.visionModel).toBe("qwen3.8-omni-flash");
  });
});

describe("eBay configuration status", () => {
  it("reports missing eBay settings without pretending to be ready", () => {
    configureSupabase();
    const config = getPublicConfig();
    expect(config.providers.research).toMatchObject({
      id: "ebay_browse",
      demo: false,
      configured: false,
    });
    expect(config.providers.marketplace).toMatchObject({
      id: "ebay",
      demo: false,
      configured: false,
    });
    expect(config.providers.marketplace.note).toContain("EBAY_REFRESH_TOKEN");
    expect(config.providers.marketplace.note).toContain("EBAY_MERCHANT_LOCATION_KEY");
    expect(config.providers.marketplace.note).toContain("EBAY_SELLER_USER_IDS");
    expect(getEbayConfig().publishConfigured).toBe(false);
    expect(getEbayConfig().listingManagementConfigured).toBe(false);
  });

  it("requires an explicit authorized seller user before enabling live eBay actions", () => {
    configureSupabase();
    configureEbay({ EBAY_SELLER_USER_IDS: "" });
    const config = getPublicConfig();
    expect(config.providers.research.configured).toBe(true);
    expect(config.providers.marketplace.configured).toBe(false);
    expect(config.providers.marketplace.note).toContain("EBAY_SELLER_USER_IDS");
    expect(config.providers.marketplace.envVars).toContain("EBAY_SELLER_USER_IDS");
    expect(getEbayConfig().listingManagementConfigured).toBe(false);
    expect(getEbayConfig().publishConfigured).toBe(false);
  });

  it("exposes configured eBay listing management without leaking any secret values", () => {
    configureSupabase();
    process.env.OPENCODE_API_KEY = "oc_sk_connected_dev";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-connected_prod_secret";
    configureEbay({ EBAY_TRADING_COMPATIBILITY_LEVEL: "1400" });
    const config = getPublicConfig();
    expect(config.providers.marketplace.configured).toBe(true);
    expect(config.providers.marketplace.note).toContain("production");
    expect(config.providers.marketplace.note).toContain("Not verified");
    expect(config.providers.marketplace.envVars).toContain(
      "EBAY_TRADING_COMPATIBILITY_LEVEL",
    );
    expect(getEbayConfig().listingManagementConfigured).toBe(true);
    expect(getEbayConfig().tradingCompatibilityLevel).toBe("1400");
    const serialized = JSON.stringify(config);
    expect(serialized).not.toContain("oc_sk_connected_dev");
    expect(serialized).not.toContain("sk-or-v1-connected_prod_secret");
    expect(serialized).not.toContain("super-secret-client-secret");
    expect(serialized).not.toContain("super-secret-refresh-token");
    expect(serialized).toContain("public-anon-key");
  });

  it("requires complete eBay Sell policies before marking the marketplace configured", () => {
    configureSupabase();
    configureEbay({ EBAY_RETURN_POLICY_ID: "" });
    const config = getPublicConfig();
    expect(config.providers.research.configured).toBe(true);
    expect(getEbayConfig().listingManagementConfigured).toBe(true);
    expect(config.providers.marketplace.configured).toBe(false);
    expect(config.providers.marketplace.note).toContain("EBAY_RETURN_POLICY_ID");
  });

  it("supports an optional free-shipping fulfillment policy without requiring it", () => {
    configureSupabase();
    configureEbay();
    let config = getPublicConfig();
    expect(config.providers.marketplace.configured).toBe(true);
    expect(config.providers.marketplace.envVars).toContain(
      "EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID",
    );
    expect(config.providers.marketplace.note).toContain(
      "EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID",
    );
    expect(getEbayConfig().freeShippingFulfillmentPolicyId).toBeNull();
    expect(getEbayConfig().publishConfigured).toBe(true);

    process.env.EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID = "free-shipping-policy-1";
    config = getPublicConfig();
    expect(getEbayConfig().freeShippingFulfillmentPolicyId).toBe(
      "free-shipping-policy-1",
    );
    expect(config.providers.marketplace.configured).toBe(true);
    expect(JSON.stringify(config)).not.toContain("free-shipping-policy-1");
  });

  it("supports explicit demo research/marketplace overrides and reflects sandbox environment", () => {
    configureSupabase();
    configureEbay({ EBAY_ENVIRONMENT: "sandbox" });
    process.env.RESEARCH_PROVIDER = "demo";
    process.env.MARKETPLACE_PROVIDER = "demo";
    const config = getPublicConfig();
    expect(config.storage).toMatchObject({ kind: "supabase", configured: true });
    expect(config.providers.research).toMatchObject({
      id: "demo",
      demo: true,
      configured: true,
    });
    expect(config.providers.marketplace).toMatchObject({
      id: "demo",
      demo: true,
      configured: true,
    });
    delete process.env.MARKETPLACE_PROVIDER;
    expect(getPublicConfig().providers.marketplace.note).toContain("sandbox");
  });
});
