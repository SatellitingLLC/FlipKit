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
import { ForbiddenError, ProviderNotConfiguredError } from "@/lib/errors";
import { assertAuthorizedEbaySeller } from "@/server/ebay/authorization";
import {
  resolveAiProvider,
  resolveEbayListingConfig,
  resolveListingProvider,
  resolveListingRevisionProvider,
  resolveMarketplaceAdapter,
  resolveResearchProvider,
} from "@/server/providers";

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
  "AI_PROVIDER",
  "LISTING_PROVIDER",
  "OPENCODE_API_KEY",
  "OPENROUTER_API_KEY",
  "VERCEL_ENV",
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
  process.env.AI_PROVIDER = "auto";
  process.env.LISTING_PROVIDER = "auto";
  process.env.EBAY_ENVIRONMENT = "sandbox";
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

describe("server AI provider resolution", () => {
  it("uses OpenCode Console in non-production when its key is set, and fails closed when missing", () => {
    expect(() => resolveAiProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveAiProvider()).toThrow("OPENCODE_API_KEY");
    expect(() => resolveListingProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveListingProvider()).toThrow("OPENCODE_API_KEY");
    expect(() => resolveListingRevisionProvider()).toThrow(ProviderNotConfiguredError);

    process.env.OPENCODE_API_KEY = "oc_sk_local_provider";
    const analysis = resolveAiProvider();
    expect(analysis.id).toBe("opencode");
    expect(analysis).not.toHaveProperty("demo");
    expect(resolveListingProvider().id).toBe("opencode");
    const revision = resolveListingRevisionProvider();
    expect(revision.id).toBe("opencode");
    expect(revision.label).toContain("OpenCode Console");
  });

  it("keeps the production OpenRouter path and does not silently fall back", () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.OPENCODE_API_KEY = "oc_sk_dev_only";

    expect(() => resolveAiProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveAiProvider()).toThrow("Add OPENROUTER_API_KEY");
    expect(() => resolveListingProvider()).toThrow("OPENROUTER_API_KEY");
    expect(() => resolveListingRevisionProvider()).toThrow("Add OPENROUTER_API_KEY");

    process.env.OPENROUTER_API_KEY = "sk-or-v1-production_provider";
    expect(resolveAiProvider().id).toBe("openrouter");
    expect(resolveListingProvider().id).toBe("openrouter");
    const revision = resolveListingRevisionProvider();
    expect(revision.id).toBe("openrouter");
    expect(revision.label).toBe("OpenRouter listing refresh");
  });

  it("routes Vercel Preview auto AI to OpenCode even when NODE_ENV=production", () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.VERCEL_ENV = "preview";
    expect(() => resolveAiProvider()).toThrow("OPENCODE_API_KEY");
    process.env.OPENCODE_API_KEY = "oc_sk_preview";
    expect(resolveAiProvider().id).toBe("opencode");
  });

  it("rejects removed demo provider overrides", () => {
    process.env.AI_PROVIDER = " Demo ";
    process.env.LISTING_PROVIDER = "DEMO";
    expect(() => resolveAiProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveAiProvider()).toThrow("invalid value");
    expect(() => resolveListingProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveListingProvider()).toThrow("invalid value");
    expect(() => resolveListingRevisionProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveListingRevisionProvider()).toThrow("invalid value");
  });

  it("fails closed on unset or invalid AI provider enum values", () => {
    delete process.env.AI_PROVIDER;
    expect(() => resolveAiProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveAiProvider()).toThrow("AI_PROVIDER is required");

    process.env.AI_PROVIDER = "not-a-provider";
    expect(() => resolveAiProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveAiProvider()).toThrow("invalid value");
  });
});

describe("live eBay environment-scoped research and marketplace resolution", () => {
  it("requires active-environment eBay credentials and ignores removed provider selectors", () => {
    process.env.RESEARCH_PROVIDER = "demo";
    process.env.MARKETPLACE_PROVIDER = "demo";
    expect(() => resolveResearchProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveResearchProvider()).toThrow("EBAY_SANDBOX_CLIENT_ID");
    expect(() => resolveMarketplaceAdapter()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveMarketplaceAdapter()).toThrow("eBay publishing");
    expect(() => resolveMarketplaceAdapter()).toThrow("EBAY_SANDBOX_CLIENT_ID");

    process.env.RESEARCH_PROVIDER = "bogus";
    process.env.MARKETPLACE_PROVIDER = "bogus";
    expect(() => resolveResearchProvider()).toThrow("EBAY_SANDBOX_CLIENT_ID");
    expect(() => resolveMarketplaceAdapter()).toThrow("EBAY_SANDBOX_CLIENT_ID");
  });

  it("rejects missing or invalid EBAY_ENVIRONMENT before live calls", () => {
    process.env.EBAY_SANDBOX_CLIENT_ID = "client-id";
    process.env.EBAY_SANDBOX_CLIENT_SECRET = "client-secret";
    process.env.EBAY_SELLER_USER_IDS = "user-a";
    delete process.env.EBAY_ENVIRONMENT;
    expect(() => resolveResearchProvider()).toThrow("EBAY_ENVIRONMENT");
    expect(() => resolveEbayListingConfig()).toThrow("EBAY_ENVIRONMENT");
    process.env.EBAY_ENVIRONMENT = "staging";
    expect(() => resolveResearchProvider()).toThrow("EBAY_ENVIRONMENT");
    expect(() => resolveEbayListingConfig()).toThrow("EBAY_ENVIRONMENT");
  });
});

describe("live eBay listing-management config resolution", () => {
  it("accepts sandbox listing credentials without publishing policies and reports missing values", () => {
    expect(() => resolveEbayListingConfig()).toThrow("EBAY_SANDBOX_CLIENT_ID");

    process.env.EBAY_SANDBOX_CLIENT_ID = "client-id";
    process.env.EBAY_SANDBOX_CLIENT_SECRET = "client-secret";
    expect(() => resolveEbayListingConfig()).toThrow("EBAY_SANDBOX_REFRESH_TOKEN");

    process.env.EBAY_SANDBOX_REFRESH_TOKEN = "refresh-token";
    expect(() => resolveEbayListingConfig()).toThrow("EBAY_SELLER_USER_IDS");

    process.env.EBAY_SELLER_USER_IDS = "user-a, user-b";
    process.env.EBAY_ENVIRONMENT = "sandbox";
    process.env.EBAY_TRADING_COMPATIBILITY_LEVEL = "1400";

    const config = resolveEbayListingConfig();
    expect(config).toMatchObject({
      environment: "sandbox",
      clientId: "client-id",
      clientSecret: "client-secret",
      refreshToken: "refresh-token",
      tradingCompatibilityLevel: "1400",
      listingManagementConfigured: true,
    });
  });

  it("reads production credentials only from EBAY_PRODUCTION_* with no unsuffixed fallback", () => {
    process.env.EBAY_ENVIRONMENT = "production";
    process.env.EBAY_CLIENT_ID = "legacy-client";
    process.env.EBAY_CLIENT_SECRET = "legacy-secret";
    process.env.EBAY_REFRESH_TOKEN = "legacy-refresh";
    process.env.EBAY_SELLER_USER_IDS = "user-a";
    process.env.EBAY_SANDBOX_CLIENT_ID = "sandbox-client";
    process.env.EBAY_SANDBOX_CLIENT_SECRET = "sandbox-secret";
    process.env.EBAY_SANDBOX_REFRESH_TOKEN = "sandbox-refresh";

    expect(() => resolveEbayListingConfig()).toThrow("EBAY_PRODUCTION_CLIENT_ID");
    process.env.EBAY_PRODUCTION_CLIENT_ID = "production-client";
    expect(() => resolveEbayListingConfig()).toThrow("EBAY_PRODUCTION_CLIENT_SECRET");
    process.env.EBAY_PRODUCTION_CLIENT_SECRET = "production-secret";
    expect(() => resolveEbayListingConfig()).toThrow("EBAY_PRODUCTION_REFRESH_TOKEN");
    process.env.EBAY_PRODUCTION_REFRESH_TOKEN = "production-refresh";

    const config = resolveEbayListingConfig();
    expect(config).toMatchObject({
      environment: "production",
      clientId: "production-client",
      clientSecret: "production-secret",
      refreshToken: "production-refresh",
      listingManagementConfigured: true,
    });

    process.env.EBAY_ENVIRONMENT = "sandbox";
    const sandbox = resolveEbayListingConfig();
    expect(sandbox).toMatchObject({
      environment: "sandbox",
      clientId: "sandbox-client",
      clientSecret: "sandbox-secret",
      refreshToken: "sandbox-refresh",
    });
  });
});

describe("eBay seller-owner authorization", () => {
  it("fails closed without an allowlist and permits only listed user IDs", () => {
    expect(() => assertAuthorizedEbaySeller({ id: "user-a" })).toThrow(
      ProviderNotConfiguredError,
    );
    expect(() => assertAuthorizedEbaySeller({ id: "user-a" })).toThrow(
      "EBAY_SELLER_USER_IDS",
    );

    process.env.EBAY_SELLER_USER_IDS = "user-a, user-b";
    expect(() => assertAuthorizedEbaySeller({ id: "user-a" })).not.toThrow();
    expect(() => assertAuthorizedEbaySeller({ id: "user-b" })).not.toThrow();

    let error: unknown;
    try {
      assertAuthorizedEbaySeller({ id: "other-user" });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error).toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect((error as Error).message).not.toContain("user-a");
  });
});
