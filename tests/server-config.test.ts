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
  getSupabaseServiceRoleConfigStatus,
  parseAiProviderChoice,
  resolveAiProviderId,
} from "@/lib/config/server";

const ENV_KEYS = [
  "VERCEL_ENV",
  "AUTH_SIGNUP_ENABLED",
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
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

function configureProviderEnums() {
  process.env.AI_PROVIDER = "auto";
  process.env.LISTING_PROVIDER = "auto";
  process.env.RESEARCH_PROVIDER = "ebay_browse";
  process.env.MARKETPLACE_PROVIDER = "ebay";
  process.env.EBAY_ENVIRONMENT = "sandbox";
}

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

function serviceRoleJwt(role = "service_role"): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
    "base64url",
  );
  const payload = Buffer.from(JSON.stringify({ role, sub: "server" })).toString(
    "base64url",
  );
  return `${header}.${payload}.signature`;
}

function anonJwt(): string {
  return serviceRoleJwt("anon");
}

describe("strict configuration and AI routing", () => {
  it("trim/case-normalizes provider choices and fails closed on unset/invalid values", () => {
    expect(parseAiProviderChoice("  AUTO ")).toEqual({ ok: true, value: "auto" });
    expect(parseAiProviderChoice("OpenRouter")).toEqual({
      ok: true,
      value: "openrouter",
    });
    expect(parseAiProviderChoice(" DEMO ")).toEqual({ ok: true, value: "demo" });
    expect(parseAiProviderChoice(undefined).ok).toBe(false);
    expect(parseAiProviderChoice("bogus").ok).toBe(false);
    // Legacy `openai` is no longer accepted as an alias.
    expect(parseAiProviderChoice("openai").ok).toBe(false);
  });

  it("routes auto to OpenCode on development/preview and OpenRouter in production", () => {
    expect(defaultAiProviderForEnvironment("development", undefined)).toBe("opencode");
    expect(defaultAiProviderForEnvironment("test", undefined)).toBe("opencode");
    expect(defaultAiProviderForEnvironment("production", undefined)).toBe("openrouter");
    expect(defaultAiProviderForEnvironment("production", "preview")).toBe("opencode");
    expect(defaultAiProviderForEnvironment("development", "preview")).toBe("opencode");
    expect(defaultAiProviderForEnvironment("development", "production")).toBe(
      "openrouter",
    );
  });

  it("fails closed when provider enums are unset instead of falling through", () => {
    configureSupabase();
    const config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({
      id: "invalid",
      configured: false,
      demo: false,
    });
    expect(config.providers.ai.note).toContain("AI_PROVIDER is required");
    expect(config.providers.listing).toMatchObject({ id: "invalid", configured: false });
    expect(config.providers.research).toMatchObject({ id: "invalid", configured: false });
    expect(config.providers.research.note).toContain("RESEARCH_PROVIDER is required");
    expect(config.providers.marketplace).toMatchObject({
      id: "invalid",
      configured: false,
    });
    expect(config.providers.marketplace.note).toContain(
      "MARKETPLACE_PROVIDER is required",
    );
    expect(resolveAiProviderId("analysis")).toMatchObject({
      provider: "invalid",
      intended: null,
      error: expect.stringContaining("AI_PROVIDER is required"),
    });
  });

  it("always uses Supabase storage and reports missing credentials without silent demo fallback", () => {
    configureProviderEnums();
    process.env.OPENAI_API_KEY = "legacy-openai-key-must-be-ignored";
    const config = getPublicConfig();
    expect(config.version).toBe("0.2.0");
    expect(config.storage).toMatchObject({ kind: "supabase", configured: false });
    expect(config.storage.note).toContain("SUPABASE_URL");
    expect(config.supabase).toBeNull();
    expect(config.auth).toEqual({ signupEnabled: false });
    expect(config).not.toHaveProperty("mode");
    expect(config).not.toHaveProperty("features");
    expect(config.providers.ai).toMatchObject({
      id: "opencode",
      demo: false,
      configured: false,
    });
    expect(config.providers.ai.note).toContain("OPENCODE_API_KEY");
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

  it("reports configured Supabase storage and accepts NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", () => {
    configureProviderEnums();
    process.env.SUPABASE_URL = "https://demo-project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_public_key";
    const config = getPublicConfig();
    expect(config.storage).toMatchObject({ kind: "supabase", configured: true });
    expect(config.storage.note).toContain("row-level security");
    expect(config.supabase).toEqual({
      url: "https://demo-project.supabase.co",
      anonKey: "sb_publishable_public_key",
    });
  });

  it("rejects service_role and sb_secret_ keys in public Supabase config and public output", () => {
    configureProviderEnums();
    configureSupabase();
    const secretKey = "sb_secret_do_not_expose_123";
    process.env.SUPABASE_ANON_KEY = secretKey;
    let config = getPublicConfig();
    expect(config.supabase).toBeNull();
    expect(config.storage.configured).toBe(false);
    expect(config.storage.note).toContain("Service-role");
    expect(JSON.stringify(config)).not.toContain(secretKey);

    process.env.SUPABASE_ANON_KEY = serviceRoleJwt("service_role");
    config = getPublicConfig();
    expect(config.supabase).toBeNull();
    expect(JSON.stringify(config)).not.toContain(serviceRoleJwt("service_role"));

    process.env.SUPABASE_ANON_KEY = anonJwt();
    config = getPublicConfig();
    expect(config.supabase?.anonKey).toBe(anonJwt());
  });

  it("validates server-only SUPABASE_SERVICE_ROLE_KEY for account deletion", () => {
    process.env.SUPABASE_URL = "https://demo-project.supabase.co";
    expect(getSupabaseServiceRoleConfigStatus().config).toBeNull();
    expect(getSupabaseServiceRoleConfigStatus().error).toContain(
      "SUPABASE_SERVICE_ROLE_KEY",
    );

    process.env.SUPABASE_SERVICE_ROLE_KEY = anonJwt();
    expect(getSupabaseServiceRoleConfigStatus().config).toBeNull();
    expect(getSupabaseServiceRoleConfigStatus().error).toContain("service-role");

    process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_server_key";
    expect(getSupabaseServiceRoleConfigStatus()).toMatchObject({
      config: {
        url: "https://demo-project.supabase.co",
        serviceRoleKey: "sb_secret_server_key",
      },
      error: null,
    });

    process.env.SUPABASE_SERVICE_ROLE_KEY = serviceRoleJwt("service_role");
    expect(getSupabaseServiceRoleConfigStatus().config?.serviceRoleKey).toBe(
      serviceRoleJwt("service_role"),
    );
    expect(JSON.stringify(getPublicConfig())).not.toContain("service_role");
  });

  it("controls signup exposure with secure-by-default AUTH_SIGNUP_ENABLED", () => {
    configureProviderEnums();
    expect(getPublicConfig().auth.signupEnabled).toBe(false);
    process.env.AUTH_SIGNUP_ENABLED = " TRUE ";
    expect(getPublicConfig().auth.signupEnabled).toBe(true);
    process.env.AUTH_SIGNUP_ENABLED = "yes";
    expect(getPublicConfig().auth.signupEnabled).toBe(false);
  });

  it("uses OpenCode Console for non-production builds when OPENCODE_API_KEY exists", () => {
    configureProviderEnums();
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
    expect(config.providers.ai.note).toContain("Development route");
    expect(config.providers.listing).toMatchObject({ id: "opencode", configured: true });

    const gateway = getAiGatewayConfig("opencode");
    expect(gateway).toMatchObject({
      provider: "opencode",
      baseUrl: "https://opencode.ai/inference/openai/v1",
      visionModel: "gpt-6-luna",
      textModel: "gpt-6-luna",
      keyEnvVar: "OPENCODE_API_KEY",
      role: "preview",
      extraHeaders: { "x-opencode-session": "ses_test" },
    });
    expect(JSON.stringify(config)).not.toContain("oc_sk_local_secret_key");
  });

  it("routes Vercel Preview (NODE_ENV=production) auto AI to OpenCode, not OpenRouter", () => {
    configureProviderEnums();
    vi.stubEnv("NODE_ENV", "production");
    process.env.VERCEL_ENV = "preview";
    process.env.OPENCODE_API_KEY = "oc_sk_preview_key";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-should-not-be-used-in-auto-preview";
    const config = getPublicConfig();
    expect(config.environment).toBe("preview");
    expect(config.providers.ai).toMatchObject({
      id: "opencode",
      configured: true,
      demo: false,
    });
    expect(config.providers.ai.note).toContain("Preview route");
    expect(config.providers.listing).toMatchObject({ id: "opencode", configured: true });
    expect(resolveAiProviderId("analysis")).toMatchObject({
      provider: "opencode",
      explicit: false,
    });
    expect(JSON.stringify(config)).not.toContain("oc_sk_preview_key");
    expect(JSON.stringify(config)).not.toContain(
      "sk-or-v1-should-not-be-used-in-auto-preview",
    );
  });

  it("preview auto stays unconfigured when OpenCode key is missing even if OpenRouter key exists", () => {
    configureProviderEnums();
    vi.stubEnv("NODE_ENV", "production");
    process.env.VERCEL_ENV = "preview";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-prod-key";
    const config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({
      id: "opencode",
      configured: false,
    });
    expect(config.providers.ai.note).toContain("OPENCODE_API_KEY");
  });

  it("uses OpenRouter for production builds and supports model/base/header overrides", () => {
    configureProviderEnums();
    vi.stubEnv("NODE_ENV", "production");
    process.env.OPENROUTER_API_KEY = "sk-or-v1-production-secret";
    process.env.OPENROUTER_SITE_URL = "https://flipkit.example";
    process.env.OPENROUTER_APP_NAME = "FlipKit Production";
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
  });

  it("does not silently fall back to demo in production when the OpenRouter key is missing", () => {
    configureProviderEnums();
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
    expect(resolveAiProviderId("analysis").provider).toBe("openrouter");
    expect(config.storage.configured).toBe(true);
    expect(config.supabase).toEqual({
      url: "https://demo-project.supabase.co",
      anonKey: "public-anon-key",
    });
  });

  it("supports explicit case-insensitive provider overrides and rejects invalid values", () => {
    configureProviderEnums();
    vi.stubEnv("NODE_ENV", "production");
    configureSupabase();
    process.env.OPENCODE_API_KEY = "oc_sk_dev_route";
    process.env.AI_PROVIDER = "  OPENCODE ";
    process.env.LISTING_PROVIDER = "openrouter";
    let config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({ id: "opencode", configured: true });
    expect(config.providers.listing).toMatchObject({
      id: "openrouter",
      configured: false,
    });

    process.env.AI_PROVIDER = "invalid-provider";
    process.env.LISTING_PROVIDER = "demo";
    config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({ id: "invalid", configured: false });
    expect(config.providers.ai.note).toContain("invalid value");
    expect(config.providers.listing).toMatchObject({
      id: "demo",
      demo: true,
      configured: true,
    });
    expect(resolveAiProviderId("analysis")).toMatchObject({ provider: "invalid" });
    expect(resolveAiProviderId("listing")).toMatchObject({
      provider: "demo",
      explicit: true,
    });
  });

  it("omits x-opencode-session unless OPENCODE_SESSION_ID is explicitly configured", () => {
    process.env.OPENCODE_API_KEY = "oc_sk_session_test";
    const gateway = getAiGatewayConfig("opencode");
    expect(gateway?.extraHeaders).toEqual({});
    expect(gateway?.extraHeaders).not.toHaveProperty("x-opencode-session");

    process.env.OPENCODE_SESSION_ID = "ses_explicit";
    expect(getAiGatewayConfig("opencode")?.extraHeaders).toEqual({
      "x-opencode-session": "ses_explicit",
    });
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
  it("requires explicit valid provider enums and EBAY_ENVIRONMENT", () => {
    configureEbay();
    let config = getPublicConfig();
    expect(config.providers.research).toMatchObject({ id: "invalid", configured: false });
    expect(config.providers.marketplace).toMatchObject({
      id: "invalid",
      configured: false,
    });
    expect(getEbayConfig().researchConfigured).toBe(false);
    expect(getEbayConfig().listingManagementConfigured).toBe(false);
    expect(getEbayConfig().publishConfigured).toBe(false);

    process.env.RESEARCH_PROVIDER = "  DEMO ";
    process.env.MARKETPLACE_PROVIDER = "eBaY";
    config = getPublicConfig();
    expect(config.providers.research).toMatchObject({
      id: "demo",
      demo: true,
      configured: true,
    });
    // EBAY_ENVIRONMENT is still unset/invalid -> live eBay stays unconfigured.
    expect(config.providers.marketplace).toMatchObject({
      id: "ebay",
      configured: false,
    });
    expect(config.providers.marketplace.note).toContain("EBAY_ENVIRONMENT");
    expect(getEbayConfig().publishConfigured).toBe(false);

    process.env.EBAY_ENVIRONMENT = "staging";
    expect(getEbayConfig().environmentConfigured).toBe(false);
    process.env.EBAY_ENVIRONMENT = " SANDBOX ";
    expect(getEbayConfig().environmentConfigured).toBe(true);
    expect(getEbayConfig().environment).toBe("sandbox");
    expect(getEbayConfig().publishConfigured).toBe(true);
  });

  it("rejects invalid provider enums instead of falling through to live", () => {
    configureProviderEnums();
    process.env.RESEARCH_PROVIDER = "ebay";
    process.env.MARKETPLACE_PROVIDER = "amazon";
    configureSupabase();
    configureEbay();
    const config = getPublicConfig();
    expect(config.providers.research).toMatchObject({ id: "invalid", configured: false });
    expect(config.providers.marketplace).toMatchObject({
      id: "invalid",
      configured: false,
    });
    expect(config.providers.marketplace.note).toContain("invalid value");
  });

  it("reports missing eBay settings without pretending to be ready", () => {
    configureProviderEnums();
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
    configureProviderEnums();
    configureSupabase();
    configureEbay({ EBAY_SELLER_USER_IDS: "" });
    const config = getPublicConfig();
    expect(config.providers.research.configured).toBe(true);
    expect(config.providers.marketplace.configured).toBe(false);
    expect(config.providers.marketplace.note).toContain("EBAY_SELLER_USER_IDS");
    expect(getEbayConfig().listingManagementConfigured).toBe(false);
    expect(getEbayConfig().publishConfigured).toBe(false);
  });

  it("exposes configured eBay listing management without leaking any secret values", () => {
    configureProviderEnums();
    configureSupabase();
    process.env.OPENCODE_API_KEY = "oc_sk_connected_dev";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-connected_prod_secret";
    configureEbay({ EBAY_TRADING_COMPATIBILITY_LEVEL: "1400" });
    const config = getPublicConfig();
    expect(config.providers.marketplace.configured).toBe(true);
    expect(config.providers.marketplace.note).toContain("sandbox");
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
    configureProviderEnums();
    configureSupabase();
    configureEbay({ EBAY_RETURN_POLICY_ID: "" });
    const config = getPublicConfig();
    expect(config.providers.research.configured).toBe(true);
    expect(getEbayConfig().listingManagementConfigured).toBe(true);
    expect(config.providers.marketplace.configured).toBe(false);
    expect(config.providers.marketplace.note).toContain("EBAY_RETURN_POLICY_ID");
  });

  it("supports an optional free-shipping fulfillment policy without requiring it", () => {
    configureProviderEnums();
    configureSupabase();
    configureEbay();
    let config = getPublicConfig();
    expect(config.providers.marketplace.configured).toBe(true);
    expect(config.providers.marketplace.envVars).toContain(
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
    configureProviderEnums();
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
    process.env.MARKETPLACE_PROVIDER = "ebay";
    expect(getPublicConfig().providers.marketplace.note).toContain("sandbox");
  });
});
