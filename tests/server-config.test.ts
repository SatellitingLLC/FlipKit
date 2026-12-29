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
  getEbayAppConfig,
  getPublicConfig,
  getSupabaseServiceRoleConfigStatus,
  parseAiProviderChoice,
  resolveAiProviderId,
} from "@/lib/config/server";

const EBAY_SCOPED_KEYS = ["CLIENT_ID", "CLIENT_SECRET", "RUNAME"] as const;
const EBAY_SANDBOX_KEYS = EBAY_SCOPED_KEYS.map((key) => `EBAY_SANDBOX_${key}`);
const EBAY_PRODUCTION_KEYS = EBAY_SCOPED_KEYS.map((key) => `EBAY_PRODUCTION_${key}`);
const ENV_KEYS = [
  "VERCEL_ENV",
  "AUTH_SIGNUP_ENABLED",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SECRET_KEY",
  "AI_PROVIDER",
  "LISTING_PROVIDER",
  "OPENCODE_API_KEY",
  "OPENCODE_MODEL",
  "OPENCODE_SESSION_ID",
  "OPENROUTER_API_KEY",
  "OPENROUTER_BASE_URL",
  "OPENROUTER_MODEL",
  "OPENROUTER_SITE_URL",
  "OPENROUTER_APP_NAME",
  "EBAY_API_ENV",
  "EBAY_SELLER_USER_IDS",
  "EBAY_SANDBOX_REFRESH_TOKEN",
  "EBAY_PRODUCTION_REFRESH_TOKEN",
  "EBAY_MARKETPLACE_ID",
  "EBAY_TRADING_COMPATIBILITY_LEVEL",
  ...EBAY_SANDBOX_KEYS,
  ...EBAY_PRODUCTION_KEYS,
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
  process.env.EBAY_API_ENV = "sandbox";
}

function configureSupabase() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://demo-project.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_public_key";
}

function configureEbay(environment: "sandbox" | "production" = "sandbox") {
  const prefix = environment === "sandbox" ? "EBAY_SANDBOX_" : "EBAY_PRODUCTION_";
  process.env[`${prefix}CLIENT_ID`] = `${environment}-client-id-value`;
  process.env[`${prefix}CLIENT_SECRET`] = `${environment}-super-secret-client-secret`;
  process.env[`${prefix}RUNAME`] = `${environment}-seller-runame`;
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

describe("strict configuration and AI routing", () => {
  it("normalizes AI provider choices, routes by environment, and fails closed", () => {
    expect(parseAiProviderChoice("  AUTO ")).toEqual({ ok: true, value: "auto" });
    expect(parseAiProviderChoice("OpenCode")).toEqual({ ok: true, value: "opencode" });
    expect(parseAiProviderChoice("OpenRouter")).toEqual({
      ok: true,
      value: "openrouter",
    });
    for (const invalid of [" DEMO ", "openai", "bogus", undefined]) {
      expect(parseAiProviderChoice(invalid).ok).toBe(false);
    }
    expect(defaultAiProviderForEnvironment("development", undefined)).toBe("opencode");
    expect(defaultAiProviderForEnvironment("production", undefined)).toBe("openrouter");
    expect(defaultAiProviderForEnvironment("production", "preview")).toBe("opencode");
    expect(defaultAiProviderForEnvironment("development", "production")).toBe(
      "openrouter",
    );
  });

  it("reports missing live credentials and secure Supabase/signup state", () => {
    configureProviderEnums();
    let config = getPublicConfig();
    expect(config).toMatchObject({
      version: "0.2.0",
      supabase: null,
      auth: { signupEnabled: false },
      storage: { kind: "supabase", configured: false },
    });
    expect(config.storage.note).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(config.providers.ai).toMatchObject({ id: "opencode", configured: false });
    expect(config.providers.ai.note).toContain("OPENCODE_API_KEY");
    expect(config.providers.research).toMatchObject({
      id: "ebay_browse",
      configured: false,
    });
    expect(config.providers.research.note).toContain("EBAY_SANDBOX_CLIENT_ID");
    expect(config.providers.marketplace.note).toContain("EBAY_SANDBOX_CLIENT_ID");
    for (const status of Object.values(config.providers)) {
      expect(status).not.toHaveProperty("demo");
    }

    configureSupabase();
    process.env.AUTH_SIGNUP_ENABLED = " TRUE ";
    config = getPublicConfig();
    expect(config.supabase).toEqual({
      url: "https://demo-project.supabase.co",
      anonKey: "sb_publishable_public_key",
    });
    expect(config.auth.signupEnabled).toBe(true);
    expect(config.providers.imageEnhancement.configured).toBe(true);

    process.env.AUTH_SIGNUP_ENABLED = "yes";
    expect(getPublicConfig().auth.signupEnabled).toBe(false);
    process.env.AI_PROVIDER = "invalid";
    process.env.LISTING_PROVIDER = "invalid";
    delete process.env.OPENCODE_API_KEY;
    expect(() => resolveAiProviderId("analysis")).not.toThrow();
    expect(resolveAiProviderId("analysis")).toMatchObject({ provider: "invalid" });
    expect(getPublicConfig().providers.ai.note).toContain("invalid value");
  });

  it("rejects secret keys in public Supabase config and validates the server secret key", () => {
    configureProviderEnums();
    configureSupabase();
    const secretKey = "sb_secret_do_not_expose_123";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = secretKey;
    const config = getPublicConfig();
    expect(config.supabase).toBeNull();
    expect(config.storage.note).toContain("Secret keys");
    expect(JSON.stringify(config)).not.toContain(secretKey);
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = serviceRoleJwt("service_role");
    expect(getPublicConfig().supabase).toBeNull();

    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://demo-project.supabase.co";
    expect(getSupabaseServiceRoleConfigStatus().config).toBeNull();
    process.env.SUPABASE_SECRET_KEY = "sb_publishable_not_a_secret";
    expect(getSupabaseServiceRoleConfigStatus().error).toContain("secret key");
    process.env.SUPABASE_SECRET_KEY = "sb_secret_server_key";
    expect(getSupabaseServiceRoleConfigStatus()).toMatchObject({
      config: {
        url: "https://demo-project.supabase.co",
        serviceRoleKey: "sb_secret_server_key",
      },
      error: null,
    });
    expect(JSON.stringify(getPublicConfig())).not.toContain("sb_secret_server_key");
  });

  it("keeps OpenCode preview defaults and explicit OpenRouter configuration without leaks", () => {
    process.env.AI_PROVIDER = "auto";
    process.env.LISTING_PROVIDER = "auto";
    process.env.OPENCODE_API_KEY = "oc_sk_preview_key";
    process.env.OPENCODE_MODEL = "deepseek-v4.1-flash";
    process.env.OPENCODE_SESSION_ID = "ses_test";
    vi.stubEnv("NODE_ENV", "production");
    process.env.VERCEL_ENV = "preview";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-unused-preview";
    let config = getPublicConfig();
    expect(config.environment).toBe("preview");
    expect(config.providers.ai).toMatchObject({ id: "opencode", configured: true });
    expect(config.providers.ai.note).toContain("Preview route");
    expect(config.providers.ai.note).toContain("deepseek-v4.1-flash");
    expect(getAiGatewayConfig("opencode")).toMatchObject({
      provider: "opencode",
      baseUrl: "https://opencode.ai/inference/openai/v1",
      visionModel: "deepseek-v4.1-flash",
      textModel: "deepseek-v4.1-flash",
      role: "preview",
      extraHeaders: { "x-opencode-session": "ses_test" },
    });
    expect(JSON.stringify(config)).not.toContain("oc_sk_preview_key");
    expect(JSON.stringify(config)).not.toContain("sk-or-v1-unused-preview");

    delete process.env.OPENCODE_API_KEY;
    expect(getPublicConfig().providers.ai).toMatchObject({
      id: "opencode",
      configured: false,
    });

    process.env.VERCEL_ENV = "production";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-production-secret";
    process.env.OPENROUTER_SITE_URL = "https://flipkit.example";
    process.env.OPENROUTER_APP_NAME = "FlipKit Production";
    config = getPublicConfig();
    expect(config.providers.ai).toMatchObject({ id: "openrouter", configured: true });
    expect(getAiGatewayConfig("openrouter")).toMatchObject({
      baseUrl: "https://openrouter.ai/api/v1",
      role: "production",
      extraHeaders: {
        "HTTP-Referer": "https://flipkit.example",
        "X-OpenRouter-Title": "FlipKit Production",
      },
    });
    expect(JSON.stringify(config)).not.toContain("sk-or-v1-production-secret");

    process.env.AI_PROVIDER = "  OPENCODE ";
    process.env.LISTING_PROVIDER = "openrouter";
    process.env.OPENCODE_API_KEY = "oc_sk_override";
    expect(getPublicConfig().providers.ai).toMatchObject({
      id: "opencode",
      configured: true,
    });
    expect(getPublicConfig().providers.listing).toMatchObject({
      id: "openrouter",
      configured: true,
    });
    process.env.OPENCODE_API_KEY = "oc_sk_session_test";
    delete process.env.OPENCODE_SESSION_ID;
    expect(getAiGatewayConfig("opencode")?.extraHeaders).toEqual({});
  });
});

describe("eBay live configuration status", () => {
  it("maps environment-specific variable names and reports app-level readiness", () => {
    expect(ebayEnvVarName("sandbox", "CLIENT_ID")).toBe("EBAY_SANDBOX_CLIENT_ID");
    expect(ebayEnvVarName("sandbox", "RUNAME")).toBe("EBAY_SANDBOX_RUNAME");
    expect(ebayEnvVarName("production", "CLIENT_SECRET")).toBe(
      "EBAY_PRODUCTION_CLIENT_SECRET",
    );
    configureProviderEnums();
    configureSupabase();
    process.env.EBAY_SANDBOX_CLIENT_ID = "sandbox-client-id";
    process.env.EBAY_SANDBOX_CLIENT_SECRET = "sandbox-client-secret";
    let app = getEbayAppConfig();
    expect(app).toMatchObject({
      environment: "sandbox",
      environmentConfigured: true,
      environmentIssue: null,
      clientId: "sandbox-client-id",
      clientSecret: "sandbox-client-secret",
      ruName: null,
      marketplaceId: "EBAY_US",
      tradingCompatibilityLevel: "1323",
      researchConfigured: true,
      oauthConfigured: false,
    });
    let config = getPublicConfig();
    expect(config.providers.research.configured).toBe(true);
    expect(config.providers.marketplace.configured).toBe(false);
    expect(config.providers.marketplace.note).toContain("EBAY_SANDBOX_RUNAME");
    expect(config.providers.marketplace.envVars).toEqual([
      "EBAY_API_ENV",
      "EBAY_SANDBOX_CLIENT_ID",
      "EBAY_SANDBOX_CLIENT_SECRET",
      "EBAY_SANDBOX_RUNAME",
      "EBAY_MARKETPLACE_ID",
      "EBAY_TRADING_COMPATIBILITY_LEVEL",
    ]);

    process.env.EBAY_SANDBOX_RUNAME = "seller-runame-value";
    app = getEbayAppConfig();
    expect(app).toMatchObject({
      ruName: "seller-runame-value",
      researchConfigured: true,
      oauthConfigured: true,
    });
    config = getPublicConfig();
    expect(config.providers.marketplace.configured).toBe(true);
    expect(config.providers.marketplace.note).toContain(
      "eBay sandbox app configured. Connect your seller account in Settings.",
    );
    expect(JSON.stringify(config)).not.toContain("sandbox-client-secret");
    expect(JSON.stringify(config)).not.toContain("seller-runame-value");

    process.env.EBAY_API_ENV = "staging";
    app = getEbayAppConfig();
    expect(app).toMatchObject({
      environmentConfigured: false,
      researchConfigured: false,
      oauthConfigured: false,
    });
    expect(app.environmentIssue).toContain("EBAY_API_ENV");
  });

  it("requires valid EBAY_API_ENV, switches environments, and ignores legacy seller vars", () => {
    configureProviderEnums();
    configureSupabase();
    configureEbay("sandbox");
    configureEbay("production");
    process.env.EBAY_PRODUCTION_REFRESH_TOKEN = "production-secret-refresh-token";
    process.env.EBAY_SANDBOX_REFRESH_TOKEN = "sandbox-secret-refresh-token";
    process.env.EBAY_SELLER_USER_IDS = "legacy-user";
    const config = getPublicConfig();
    expect(config.providers.research.configured).toBe(true);
    expect(config.providers.marketplace.configured).toBe(true);
    expect(config.providers.marketplace.envVars).toContain("EBAY_SANDBOX_CLIENT_ID");
    expect(config.providers.marketplace.envVars).not.toContain(
      "EBAY_PRODUCTION_CLIENT_ID",
    );
    expect(config.providers.marketplace.envVars).not.toContain("EBAY_SELLER_USER_IDS");
    expect(config.providers.marketplace.envVars).not.toContain(
      "EBAY_SANDBOX_REFRESH_TOKEN",
    );
    expect(getEbayAppConfig()).toMatchObject({
      environment: "sandbox",
      clientId: "sandbox-client-id-value",
      clientSecret: "sandbox-super-secret-client-secret",
      ruName: "sandbox-seller-runame",
      tradingCompatibilityLevel: "1323",
    });

    process.env.EBAY_API_ENV = "production";
    expect(getEbayAppConfig()).toMatchObject({
      environment: "production",
      clientId: "production-client-id-value",
      clientSecret: "production-super-secret-client-secret",
      ruName: "production-seller-runame",
    });
    expect(getPublicConfig().providers.marketplace.note).toContain("production");
    expect(getPublicConfig().providers.marketplace.envVars).toContain(
      "EBAY_PRODUCTION_CLIENT_ID",
    );

    delete process.env.EBAY_PRODUCTION_CLIENT_SECRET;
    expect(getEbayAppConfig().researchConfigured).toBe(false);
    expect(getPublicConfig().providers.research.note).toContain(
      "EBAY_PRODUCTION_CLIENT_SECRET",
    );
    process.env.EBAY_PRODUCTION_CLIENT_SECRET = "production-super-secret-client-secret";
    delete process.env.EBAY_PRODUCTION_RUNAME;
    expect(getEbayAppConfig()).toMatchObject({
      researchConfigured: true,
      oauthConfigured: false,
      ruName: null,
    });
    expect(getPublicConfig().providers.marketplace.note).toContain(
      "EBAY_PRODUCTION_RUNAME",
    );

    process.env.EBAY_API_ENV = "staging";
    expect(getPublicConfig().providers.research.configured).toBe(false);
    expect(getPublicConfig().providers.research.note).toContain("EBAY_API_ENV");
    expect(getPublicConfig().providers.research.envVars).toEqual(["EBAY_API_ENV"]);
    delete process.env.EBAY_API_ENV;
    expect(getPublicConfig().providers.research.note).toContain(
      "EBAY_API_ENV is required",
    );
    process.env.EBAY_API_ENV = " SANDBOX ";
    expect(getEbayAppConfig()).toMatchObject({
      environment: "sandbox",
      environmentConfigured: true,
    });

    process.env.OPENCODE_API_KEY = "oc_sk_connected_dev";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-connected_prod_secret";
    const serialized = JSON.stringify(getPublicConfig());
    expect(serialized).not.toContain("oc_sk_connected_dev");
    expect(serialized).not.toContain("sk-or-v1-connected_prod_secret");
    expect(serialized).not.toContain("sandbox-super-secret-client-secret");
    expect(serialized).not.toContain("sandbox-secret-refresh-token");
    expect(serialized).not.toContain("legacy-user");
  });
});
