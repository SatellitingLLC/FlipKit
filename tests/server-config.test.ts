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
  ebayEnvVarName,
  getAiGatewayConfig,
  getEbayConfig,
  getPublicConfig,
  getSupabaseServiceRoleConfigStatus,
  parseAiProviderChoice,
  resolveAiProviderId,
} from "@/lib/config/server";

const EBAY_SCOPED_KEYS = [
  "CLIENT_ID",
  "CLIENT_SECRET",
  "REFRESH_TOKEN",
  "FULFILLMENT_POLICY_ID",
  "FREE_SHIPPING_FULFILLMENT_POLICY_ID",
  "PAYMENT_POLICY_ID",
  "RETURN_POLICY_ID",
  "MERCHANT_LOCATION_KEY",
] as const;

const EBAY_SANDBOX_KEYS = EBAY_SCOPED_KEYS.map((key) => `EBAY_SANDBOX_${key}`);
const EBAY_PRODUCTION_KEYS = EBAY_SCOPED_KEYS.map((key) => `EBAY_PRODUCTION_${key}`);
const LEGACY_EBAY_KEYS = EBAY_SCOPED_KEYS.map((key) => `EBAY_${key}`);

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
  // Legacy native-OpenAI variables must not configure AI.
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_VISION_MODEL",
  "OPENAI_TEXT_MODEL",
  // Removed selectors must not alter live-only resolution.
  "RESEARCH_PROVIDER",
  "MARKETPLACE_PROVIDER",
  "EBAY_ENVIRONMENT",
  "EBAY_SELLER_USER_IDS",
  "EBAY_MARKETPLACE_ID",
  "EBAY_TRADING_COMPATIBILITY_LEVEL",
  ...EBAY_SANDBOX_KEYS,
  ...EBAY_PRODUCTION_KEYS,
  ...LEGACY_EBAY_KEYS,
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
  process.env.AI_PROVIDER = "opencode";
  process.env.LISTING_PROVIDER = "opencode";
  process.env.EBAY_ENVIRONMENT = "sandbox";
}

function configureSupabase(baseUrl = "https://demo-project.supabase.co") {
  process.env.SUPABASE_URL = baseUrl;
  process.env.SUPABASE_ANON_KEY = "public-anon-key";
}

function configureEbay(
  extra: Record<string, string> = {},
  environment: "sandbox" | "production" = "sandbox",
) {
  const label = environment === "sandbox" ? "sandbox" : "production";
  const prefix = environment === "sandbox" ? "EBAY_SANDBOX_" : "EBAY_PRODUCTION_";
  process.env[`${prefix}CLIENT_ID`] = `${label}-client-id-value`;
  process.env[`${prefix}CLIENT_SECRET`] = `${label}-super-secret-client-secret`;
  process.env[`${prefix}REFRESH_TOKEN`] = `${label}-super-secret-refresh-token`;
  process.env[`${prefix}FULFILLMENT_POLICY_ID`] = `${label}-fulfillment-1`;
  process.env[`${prefix}PAYMENT_POLICY_ID`] = `${label}-payment-1`;
  process.env[`${prefix}RETURN_POLICY_ID`] = `${label}-return-1`;
  process.env[`${prefix}MERCHANT_LOCATION_KEY`] = `${label}-warehouse-1`;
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
  it("trim/case-normalizes live AI provider choices and rejects demo/unset/invalid values", () => {
    expect(parseAiProviderChoice("  AUTO ")).toEqual({ ok: true, value: "auto" });
    expect(parseAiProviderChoice("OpenCode")).toEqual({
      ok: true,
      value: "opencode",
    });
    expect(parseAiProviderChoice("OpenRouter")).toEqual({
      ok: true,
      value: "openrouter",
    });
    expect(parseAiProviderChoice(" DEMO ").ok).toBe(false);
    expect(parseAiProviderChoice(undefined).ok).toBe(false);
    expect(parseAiProviderChoice("bogus").ok).toBe(false);
    // Legacy `openai` is not accepted as an alias.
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

  it("fails closed when AI enums are unset and live eBay reports missing environment", () => {
    configureSupabase();
    const config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({
      id: "invalid",
      configured: false,
    });
    expect(config.providers.ai.note).toContain("AI_PROVIDER is required");
    expect(config.providers.listing).toMatchObject({ id: "invalid", configured: false });
    expect(config.providers.research).toMatchObject({
      id: "ebay_browse",
      configured: false,
    });
    expect(config.providers.research.note).toContain("EBAY_ENVIRONMENT");
    expect(config.providers.research.envVars).toEqual(["EBAY_ENVIRONMENT"]);
    expect(config.providers.marketplace).toMatchObject({
      id: "ebay",
      configured: false,
    });
    expect(config.providers.marketplace.note).toContain("EBAY_ENVIRONMENT");
    expect(config.providers.marketplace.envVars).toEqual(["EBAY_ENVIRONMENT"]);
    expect(resolveAiProviderId("analysis")).toMatchObject({
      provider: "invalid",
      intended: null,
      error: expect.stringContaining("AI_PROVIDER is required"),
    });
  });

  it("omits the removed demo flag from every provider status", () => {
    configureProviderEnums();
    const { providers } = getPublicConfig();
    for (const status of Object.values(providers)) {
      expect(status).not.toHaveProperty("demo");
    }
  });

  it("always uses Supabase storage and reports missing live credentials without fallback", () => {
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
      configured: false,
    });
    expect(config.providers.ai.note).toContain("OPENCODE_API_KEY");
    expect(config.providers.research).toMatchObject({
      id: "ebay_browse",
      configured: false,
    });
    expect(config.providers.research.note).toContain("EBAY_SANDBOX_CLIENT_ID");
    expect(config.providers.marketplace).toMatchObject({
      id: "ebay",
      configured: false,
    });
    expect(config.providers.marketplace.note).toContain("EBAY_SANDBOX_CLIENT_ID");
    expect(config.providers.imageEnhancement).toMatchObject({
      id: "sharp",
      configured: true,
    });
    expect(JSON.stringify(config)).not.toContain("RESEARCH_PROVIDER");
    expect(JSON.stringify(config)).not.toContain("MARKETPLACE_PROVIDER");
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

  it("reports OpenCode Console for non-production builds when OPENCODE_API_KEY exists", () => {
    configureProviderEnums();
    process.env.OPENCODE_API_KEY = "oc_sk_local_secret_key";
    process.env.OPENCODE_MODEL = "gpt-6-luna";
    process.env.OPENCODE_SESSION_ID = "ses_test";
    const config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({
      id: "opencode",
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
    process.env.AI_PROVIDER = "auto";
    process.env.LISTING_PROVIDER = "auto";
    vi.stubEnv("NODE_ENV", "production");
    process.env.VERCEL_ENV = "preview";
    process.env.OPENCODE_API_KEY = "oc_sk_preview_key";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-should-not-be-used-in-auto-preview";
    const config = getPublicConfig();
    expect(config.environment).toBe("preview");
    expect(config.providers.ai).toMatchObject({
      id: "opencode",
      configured: true,
    });
    expect(config.providers.ai.note).toContain("Preview route");
    expect(config.providers.listing).toMatchObject({ id: "opencode", configured: true });
    expect(resolveAiProviderId("analysis")).toMatchObject({
      provider: "opencode",
      explicit: false,
    });
    expect(config.providers.ai.envVars).toContain("OPENCODE_API_KEY");
    expect(config.providers.ai.envVars).not.toContain("OPENROUTER_API_KEY");
    expect(JSON.stringify(config)).not.toContain("oc_sk_preview_key");
    expect(JSON.stringify(config)).not.toContain(
      "sk-or-v1-should-not-be-used-in-auto-preview",
    );
  });

  it("preview auto stays unconfigured when OpenCode key is missing even if OpenRouter key exists", () => {
    process.env.AI_PROVIDER = "auto";
    process.env.LISTING_PROVIDER = "auto";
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

  it("keeps the OpenRouter production code path for future use without exposing keys", () => {
    process.env.AI_PROVIDER = "auto";
    process.env.LISTING_PROVIDER = "auto";
    vi.stubEnv("NODE_ENV", "production");
    process.env.OPENROUTER_API_KEY = "sk-or-v1-production-secret";
    process.env.OPENROUTER_SITE_URL = "https://flipkit.example";
    process.env.OPENROUTER_APP_NAME = "FlipKit Production";
    const config = getPublicConfig();
    expect(config.environment).toBe("production");
    expect(config.providers.ai).toMatchObject({
      id: "openrouter",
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

  it("does not fall back when the production route key is missing", () => {
    process.env.AI_PROVIDER = "auto";
    process.env.LISTING_PROVIDER = "auto";
    vi.stubEnv("NODE_ENV", "production");
    configureSupabase();
    process.env.OPENCODE_API_KEY = "oc_sk_local_only";
    const config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({
      id: "openrouter",
      configured: false,
    });
    expect(config.providers.ai.note).toContain("OPENROUTER_API_KEY");
    expect(resolveAiProviderId("analysis").provider).toBe("openrouter");
    expect(JSON.stringify(config)).not.toContain("oc_sk_local_only");
  });

  it("supports explicit live AI overrides and rejects removed demo values", () => {
    configureProviderEnums();
    vi.stubEnv("NODE_ENV", "production");
    configureSupabase();
    process.env.OPENCODE_API_KEY = "oc_sk_dev_route";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-production_override";
    process.env.AI_PROVIDER = "  OPENCODE ";
    process.env.LISTING_PROVIDER = "openrouter";
    let config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({ id: "opencode", configured: true });
    expect(config.providers.listing).toMatchObject({
      id: "openrouter",
      configured: true,
    });

    process.env.AI_PROVIDER = "invalid-provider";
    process.env.LISTING_PROVIDER = "demo";
    config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({ id: "invalid", configured: false });
    expect(config.providers.ai.note).toContain("invalid value");
    expect(config.providers.listing).toMatchObject({
      id: "invalid",
      configured: false,
    });
    expect(config.providers.listing.note).toContain("invalid value");
    expect(resolveAiProviderId("analysis")).toMatchObject({ provider: "invalid" });
    expect(resolveAiProviderId("listing")).toMatchObject({ provider: "invalid" });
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

describe("eBay live configuration status", () => {
  it("maps environment-specific eBay variable names without unsuffixed fallback", () => {
    expect(ebayEnvVarName("sandbox", "CLIENT_ID")).toBe("EBAY_SANDBOX_CLIENT_ID");
    expect(ebayEnvVarName("production", "FREE_SHIPPING_FULFILLMENT_POLICY_ID")).toBe(
      "EBAY_PRODUCTION_FREE_SHIPPING_FULFILLMENT_POLICY_ID",
    );
  });

  it("requires valid EBAY_ENVIRONMENT and reports the active suffix in status and errors", () => {
    configureProviderEnums();
    configureSupabase();
    configureEbay();
    let config = getPublicConfig();
    expect(config.providers.research).toMatchObject({
      id: "ebay_browse",
      configured: true,
    });
    expect(config.providers.marketplace).toMatchObject({ id: "ebay", configured: true });
    expect(config.providers.marketplace.note).toContain("sandbox");
    expect(config.providers.marketplace.note).toContain(
      "EBAY_SANDBOX_FREE_SHIPPING_FULFILLMENT_POLICY_ID",
    );
    expect(config.providers.marketplace.envVars).toContain("EBAY_SANDBOX_CLIENT_ID");
    expect(config.providers.marketplace.envVars).not.toContain(
      "EBAY_PRODUCTION_CLIENT_ID",
    );
    expect(config.providers.marketplace.envVars).not.toContain("MARKETPLACE_PROVIDER");

    process.env.EBAY_ENVIRONMENT = "staging";
    expect(getEbayConfig().environmentConfigured).toBe(false);
    expect(getEbayConfig().publishConfigured).toBe(false);
    config = getPublicConfig();
    expect(config.providers.research.configured).toBe(false);
    expect(config.providers.research.note).toContain("EBAY_ENVIRONMENT");
    expect(config.providers.research.envVars).toEqual(["EBAY_ENVIRONMENT"]);
    expect(config.providers.marketplace.configured).toBe(false);
    expect(config.providers.marketplace.note).toContain("EBAY_ENVIRONMENT");
    expect(config.providers.marketplace.envVars).toEqual(["EBAY_ENVIRONMENT"]);

    delete process.env.EBAY_ENVIRONMENT;
    config = getPublicConfig();
    expect(config.providers.research.configured).toBe(false);
    expect(config.providers.research.note).toContain("EBAY_ENVIRONMENT is required");
    expect(config.providers.research.envVars).toEqual(["EBAY_ENVIRONMENT"]);
    expect(config.providers.marketplace.envVars).toEqual(["EBAY_ENVIRONMENT"]);

    process.env.EBAY_ENVIRONMENT = " SANDBOX ";
    expect(getEbayConfig().environmentConfigured).toBe(true);
    expect(getEbayConfig().environment).toBe("sandbox");
    expect(getEbayConfig().publishConfigured).toBe(true);
  });

  it("ignores removed provider selectors and legacy unsuffixed eBay keys", () => {
    configureProviderEnums();
    configureSupabase();
    process.env.RESEARCH_PROVIDER = "demo";
    process.env.MARKETPLACE_PROVIDER = "demo";
    process.env.EBAY_CLIENT_ID = "legacy-client-id";
    process.env.EBAY_CLIENT_SECRET = "legacy-client-secret";
    process.env.EBAY_REFRESH_TOKEN = "legacy-refresh-token";
    process.env.EBAY_FULFILLMENT_POLICY_ID = "legacy-fulfillment";
    process.env.EBAY_PAYMENT_POLICY_ID = "legacy-payment";
    process.env.EBAY_RETURN_POLICY_ID = "legacy-return";
    process.env.EBAY_MERCHANT_LOCATION_KEY = "legacy-location";
    process.env.EBAY_SELLER_USER_IDS = "seller-user-id";

    const config = getPublicConfig();
    expect(config.providers.research).toMatchObject({
      id: "ebay_browse",
      configured: false,
    });
    expect(config.providers.research.note).toContain("EBAY_SANDBOX_CLIENT_ID");
    expect(config.providers.research.note).toContain("EBAY_SANDBOX_CLIENT_SECRET");
    expect(config.providers.marketplace).toMatchObject({
      id: "ebay",
      configured: false,
    });
    expect(config.providers.marketplace.note).toContain("EBAY_SANDBOX_REFRESH_TOKEN");
    expect(config.providers.marketplace.note).toContain(
      "EBAY_SANDBOX_MERCHANT_LOCATION_KEY",
    );
    expect(getEbayConfig().clientId).toBeNull();
    expect(getEbayConfig().publishConfigured).toBe(false);
  });

  it("reports missing settings for the active environment without pretending to be ready", () => {
    configureProviderEnums();
    configureSupabase();
    const config = getPublicConfig();
    expect(config.providers.research).toMatchObject({
      id: "ebay_browse",
      configured: false,
    });
    expect(config.providers.marketplace).toMatchObject({ id: "ebay", configured: false });
    expect(config.providers.research.note).toContain("EBAY_SANDBOX_CLIENT_ID");
    expect(config.providers.research.note).toContain("EBAY_SANDBOX_CLIENT_SECRET");
    expect(config.providers.marketplace.note).toContain("EBAY_SANDBOX_REFRESH_TOKEN");
    expect(config.providers.marketplace.note).toContain(
      "EBAY_SANDBOX_MERCHANT_LOCATION_KEY",
    );
    expect(config.providers.marketplace.note).toContain("EBAY_SELLER_USER_IDS");
    expect(config.providers.marketplace.envVars).toContain(
      "EBAY_SANDBOX_FREE_SHIPPING_FULFILLMENT_POLICY_ID",
    );
    expect(config.providers.marketplace.envVars).toContain(
      "EBAY_TRADING_COMPATIBILITY_LEVEL",
    );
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
    expect(config.providers.marketplace.envVars).toContain("EBAY_SANDBOX_CLIENT_ID");
    expect(getEbayConfig().listingManagementConfigured).toBe(true);
    expect(getEbayConfig().tradingCompatibilityLevel).toBe("1400");
    const serialized = JSON.stringify(config);
    expect(serialized).not.toContain("oc_sk_connected_dev");
    expect(serialized).not.toContain("sk-or-v1-connected_prod_secret");
    expect(serialized).not.toContain("sandbox-super-secret-client-secret");
    expect(serialized).not.toContain("sandbox-super-secret-refresh-token");
    expect(serialized).toContain("public-anon-key");
  });

  it("requires complete eBay Sell policies before marking the marketplace configured", () => {
    configureProviderEnums();
    configureSupabase();
    configureEbay({ EBAY_SANDBOX_RETURN_POLICY_ID: "" });
    const config = getPublicConfig();
    expect(config.providers.research.configured).toBe(true);
    expect(getEbayConfig().listingManagementConfigured).toBe(true);
    expect(config.providers.marketplace.configured).toBe(false);
    expect(config.providers.marketplace.note).toContain("EBAY_SANDBOX_RETURN_POLICY_ID");
  });

  it("supports an optional environment-scoped free-shipping fulfillment policy", () => {
    configureProviderEnums();
    configureSupabase();
    configureEbay();
    let config = getPublicConfig();
    expect(config.providers.marketplace.configured).toBe(true);
    expect(config.providers.marketplace.envVars).toContain(
      "EBAY_SANDBOX_FREE_SHIPPING_FULFILLMENT_POLICY_ID",
    );
    expect(getEbayConfig().freeShippingFulfillmentPolicyId).toBeNull();
    expect(getEbayConfig().publishConfigured).toBe(true);

    process.env.EBAY_SANDBOX_FREE_SHIPPING_FULFILLMENT_POLICY_ID =
      "free-shipping-policy-1";
    config = getPublicConfig();
    expect(getEbayConfig().freeShippingFulfillmentPolicyId).toBe(
      "free-shipping-policy-1",
    );
    expect(config.providers.marketplace.configured).toBe(true);
    expect(JSON.stringify(config)).not.toContain("free-shipping-policy-1");
  });

  it("switches sandbox/production blocks only via EBAY_ENVIRONMENT", () => {
    process.env.AI_PROVIDER = "opencode";
    process.env.LISTING_PROVIDER = "opencode";
    configureSupabase();
    configureEbay({}, "sandbox");
    configureEbay({}, "production");

    process.env.EBAY_ENVIRONMENT = "sandbox";
    let ebay = getEbayConfig();
    expect(ebay).toMatchObject({
      environment: "sandbox",
      clientId: "sandbox-client-id-value",
      clientSecret: "sandbox-super-secret-client-secret",
      refreshToken: "sandbox-super-secret-refresh-token",
      fulfillmentPolicyId: "sandbox-fulfillment-1",
      paymentPolicyId: "sandbox-payment-1",
      returnPolicyId: "sandbox-return-1",
      merchantLocationKey: "sandbox-warehouse-1",
      researchConfigured: true,
      listingManagementConfigured: true,
      publishConfigured: true,
    });

    process.env.EBAY_ENVIRONMENT = "production";
    ebay = getEbayConfig();
    expect(ebay).toMatchObject({
      environment: "production",
      clientId: "production-client-id-value",
      clientSecret: "production-super-secret-client-secret",
      refreshToken: "production-super-secret-refresh-token",
      fulfillmentPolicyId: "production-fulfillment-1",
      paymentPolicyId: "production-payment-1",
      returnPolicyId: "production-return-1",
      merchantLocationKey: "production-warehouse-1",
      researchConfigured: true,
      listingManagementConfigured: true,
      publishConfigured: true,
    });
    let config = getPublicConfig();
    expect(config.providers.marketplace.configured).toBe(true);
    expect(config.providers.marketplace.note).toContain("production");
    expect(config.providers.marketplace.envVars).toContain("EBAY_PRODUCTION_CLIENT_ID");
    expect(config.providers.marketplace.envVars).not.toContain("EBAY_SANDBOX_CLIENT_ID");

    delete process.env.EBAY_PRODUCTION_CLIENT_SECRET;
    ebay = getEbayConfig();
    expect(ebay.researchConfigured).toBe(false);
    expect(ebay.publishConfigured).toBe(false);
    config = getPublicConfig();
    expect(config.providers.research.configured).toBe(false);
    expect(config.providers.research.note).toContain("EBAY_PRODUCTION_CLIENT_SECRET");
    expect(config.providers.marketplace.note).toContain("EBAY_PRODUCTION_CLIENT_SECRET");

    process.env.EBAY_ENVIRONMENT = "sandbox";
    expect(getEbayConfig().publishConfigured).toBe(true);
  });
});
