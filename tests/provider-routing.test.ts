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
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EbayNotConnectedError,
  EbayReconnectRequiredError,
  EbaySetupIncompleteError,
  ForbiddenError,
  ProviderNotConfiguredError,
} from "@/lib/errors";
import { assertAuthorizedEbaySeller } from "@/server/ebay/authorization";
import { encryptEbayRefreshToken } from "@/server/ebay/connection-crypto";
import {
  markEbayReconnectRequiredIfNeeded,
  resolveAiProvider,
  resolveEbayListingConfig,
  resolveEbaySellerConfigForUser,
  resolveListingProvider,
  resolveListingRevisionProvider,
  resolveMarketplaceAdapter,
  resolveMarketplaceAdapterForUser,
  resolveResearchProvider,
} from "@/server/providers";

const EBAY_SCOPED_KEYS = [
  "CLIENT_ID",
  "CLIENT_SECRET",
  "RUNAME",
  "REFRESH_TOKEN",
  "FULFILLMENT_POLICY_ID",
  "FREE_SHIPPING_FULFILLMENT_POLICY_ID",
  "PAYMENT_POLICY_ID",
  "RETURN_POLICY_ID",
  "MERCHANT_LOCATION_KEY",
] as const;

const EBAY_SANDBOX_KEYS = EBAY_SCOPED_KEYS.map((key) => `EBAY_SANDBOX_${key}`);
const EBAY_PRODUCTION_KEYS = EBAY_SCOPED_KEYS.map((key) => `EBAY_PRODUCTION_${key}`);

const ENV_KEYS = [
  "AI_PROVIDER",
  "LISTING_PROVIDER",
  "OPENCODE_API_KEY",
  "OPENROUTER_API_KEY",
  "VERCEL_ENV",
  "RESEARCH_PROVIDER",
  "MARKETPLACE_PROVIDER",
  "EBAY_API_ENV",
  "EBAY_SELLER_USER_IDS",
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
  process.env.AI_PROVIDER = "auto";
  process.env.LISTING_PROVIDER = "auto";
  process.env.EBAY_API_ENV = "sandbox";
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

  it("rejects missing or invalid EBAY_API_ENV before live calls", () => {
    process.env.EBAY_SANDBOX_CLIENT_ID = "client-id";
    process.env.EBAY_SANDBOX_CLIENT_SECRET = "client-secret";
    process.env.EBAY_SELLER_USER_IDS = "user-a";
    delete process.env.EBAY_API_ENV;
    expect(() => resolveResearchProvider()).toThrow("EBAY_API_ENV");
    expect(() => resolveEbayListingConfig()).toThrow("EBAY_API_ENV");
    process.env.EBAY_API_ENV = "staging";
    expect(() => resolveResearchProvider()).toThrow("EBAY_API_ENV");
    expect(() => resolveEbayListingConfig()).toThrow("EBAY_API_ENV");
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
    process.env.EBAY_API_ENV = "sandbox";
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

  it("reads production credentials only from EBAY_PRODUCTION_* when EBAY_API_ENV=production", () => {
    process.env.EBAY_API_ENV = "production";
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

    process.env.EBAY_API_ENV = "sandbox";
    const sandbox = resolveEbayListingConfig();
    expect(sandbox).toMatchObject({
      environment: "sandbox",
      clientId: "sandbox-client",
      clientSecret: "sandbox-secret",
      refreshToken: "sandbox-refresh",
    });
  });
});

type FakeFilter = { op: "eq" | "neq"; column: string; value: unknown };

function makeConnectionSupabase(initialRow: Record<string, unknown> | null) {
  let row = initialRow ? { ...initialRow } : null;
  const calls: Array<{
    action: string;
    payload?: Record<string, unknown>;
    filters: FakeFilter[];
  }> = [];

  const matches = (filters: FakeFilter[]): boolean => {
    if (!row) return false;
    return filters.every((filter) =>
      filter.op === "eq"
        ? row![filter.column] === filter.value
        : row![filter.column] !== filter.value,
    );
  };

  const client = {
    from(table: string) {
      if (table !== "ebay_connections") {
        throw new Error(`Unexpected table ${table}`);
      }
      let action: "select" | "update" | "upsert" = "select";
      let payload: Record<string, unknown> = {};
      const filters: FakeFilter[] = [];
      const builder = {
        select() {
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push({ op: "eq", column, value });
          return builder;
        },
        neq(column: string, value: unknown) {
          filters.push({ op: "neq", column, value });
          return builder;
        },
        update(next: Record<string, unknown>) {
          action = "update";
          payload = next;
          return builder;
        },
        upsert(next: Record<string, unknown>) {
          action = "upsert";
          payload = next;
          return builder;
        },
        async maybeSingle() {
          calls.push({ action, payload, filters: [...filters] });
          if (action === "select") {
            return { data: matches(filters) ? { ...row } : null, error: null };
          }
          if (!matches(filters)) return { data: null, error: null };
          row = { ...row!, ...payload };
          return { data: { ...row }, error: null };
        },
        async single() {
          calls.push({ action, payload, filters: [...filters] });
          if (action === "upsert") {
            row = { ...(row ?? {}), ...payload };
            return { data: { ...row }, error: null };
          }
          return { data: matches(filters) ? { ...row } : null, error: null };
        },
      };
      return builder;
    },
  };
  return {
    client: client as unknown as SupabaseClient,
    calls,
    getRow: () => row,
  };
}

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const TEST_CLIENT_SECRET = "sandbox-super-secret";

function configureResolvableEbayApp() {
  process.env.EBAY_API_ENV = "sandbox";
  process.env.EBAY_SANDBOX_CLIENT_ID = "sandbox-client-id";
  process.env.EBAY_SANDBOX_CLIENT_SECRET = TEST_CLIENT_SECRET;
  process.env.EBAY_SANDBOX_RUNAME = "sandbox-ru-name";
}

function makeConnectionRow(overrides: Record<string, unknown> = {}) {
  return {
    user_id: USER_ID,
    environment: "sandbox",
    status: "connected",
    ebay_user_id: "ebay-seller-1",
    ebay_username: "seller_one",
    refresh_token_encrypted: encryptEbayRefreshToken("seller-refresh-token", {
      userId: USER_ID,
      environment: "sandbox",
      clientSecret: TEST_CLIENT_SECRET,
    }),
    refresh_token_expires_at: "2027-01-01T00:00:00.000Z",
    scopes: ["https://api.ebay.com/oauth/api_scope"],
    fulfillment_policy_id: "ful-1",
    free_shipping_fulfillment_policy_id: null,
    payment_policy_id: "pay-1",
    return_policy_id: "ret-1",
    merchant_location_key: "loc-1",
    merchant_location_name: "Main shelf",
    connected_at: "2026-12-28T00:00:00.000Z",
    disconnected_at: null,
    created_at: "2026-12-28T00:00:00.000Z",
    updated_at: "2026-12-28T00:00:00.000Z",
    ...overrides,
  };
}

describe("per-user eBay seller resolver", () => {
  it("fails closed with 503 when eBay app credentials or environment are missing", async () => {
    const fake = makeConnectionSupabase(null);
    await expect(
      resolveEbaySellerConfigForUser(fake.client, { id: USER_ID }),
    ).rejects.toBeInstanceOf(ProviderNotConfiguredError);
    await expect(resolveEbaySellerConfigForUser(fake.client, USER_ID)).rejects.toThrow(
      "EBAY_SANDBOX_CLIENT_ID",
    );
    expect(fake.calls).toHaveLength(0);

    process.env.EBAY_SANDBOX_CLIENT_ID = "sandbox-client-id";
    await expect(resolveEbaySellerConfigForUser(fake.client, USER_ID)).rejects.toThrow(
      "EBAY_SANDBOX_CLIENT_SECRET",
    );

    process.env.EBAY_SANDBOX_CLIENT_SECRET = TEST_CLIENT_SECRET;
    process.env.EBAY_API_ENV = "staging";
    await expect(resolveEbaySellerConfigForUser(fake.client, USER_ID)).rejects.toThrow(
      "EBAY_API_ENV",
    );
  });

  it("prefers a per-user connection row and decrypts the stored refresh token", async () => {
    configureResolvableEbayApp();
    const fake = makeConnectionSupabase(makeConnectionRow());
    const resolved = await resolveEbaySellerConfigForUser(fake.client, {
      id: USER_ID,
    });
    expect(resolved.source).toBe("connection");
    expect(resolved.config).toMatchObject({
      environment: "sandbox",
      clientId: "sandbox-client-id",
      clientSecret: TEST_CLIENT_SECRET,
      refreshToken: "seller-refresh-token",
      fulfillmentPolicyId: "ful-1",
      paymentPolicyId: "pay-1",
      returnPolicyId: "ret-1",
      merchantLocationKey: "loc-1",
      listingManagementConfigured: true,
      publishConfigured: true,
    });

    const incompleteFake = makeConnectionSupabase(
      makeConnectionRow({ return_policy_id: null }),
    );
    const incomplete = await resolveEbaySellerConfigForUser(
      incompleteFake.client,
      USER_ID,
    );
    expect(incomplete.source).toBe("connection");
    expect(incomplete.config.publishConfigured).toBe(false);
    expect(incomplete.config.listingManagementConfigured).toBe(true);
  });

  it("maps disconnected and reconnect_required rows to actionable 409 errors", async () => {
    configureResolvableEbayApp();
    const disconnectedFake = makeConnectionSupabase(
      makeConnectionRow({
        status: "disconnected",
        refresh_token_encrypted: null,
        disconnected_at: "2026-12-28T01:00:00.000Z",
      }),
    );
    await expect(
      resolveEbaySellerConfigForUser(disconnectedFake.client, USER_ID),
    ).rejects.toBeInstanceOf(EbayNotConnectedError);
    await expect(
      resolveEbaySellerConfigForUser(disconnectedFake.client, USER_ID),
    ).rejects.toMatchObject({ code: "EBAY_NOT_CONNECTED", status: 409 });

    const reconnectFake = makeConnectionSupabase(
      makeConnectionRow({ status: "reconnect_required" }),
    );
    await expect(
      resolveEbaySellerConfigForUser(reconnectFake.client, USER_ID),
    ).rejects.toBeInstanceOf(EbayReconnectRequiredError);
    await expect(
      resolveEbaySellerConfigForUser(reconnectFake.client, USER_ID),
    ).rejects.toMatchObject({
      code: "EBAY_RECONNECT_REQUIRED",
      status: 409,
      message: expect.stringContaining("Reconnect your eBay seller account in Settings"),
    });
  });

  it("marks reconnect_required when the stored token is missing or cannot be decrypted", async () => {
    configureResolvableEbayApp();
    const encryptedForOtherUser = encryptEbayRefreshToken("other-secret-token", {
      userId: OTHER_USER_ID,
      environment: "sandbox",
      clientSecret: TEST_CLIENT_SECRET,
    });
    const fake = makeConnectionSupabase(
      makeConnectionRow({ refresh_token_encrypted: encryptedForOtherUser }),
    );
    await expect(
      resolveEbaySellerConfigForUser(fake.client, USER_ID),
    ).rejects.toBeInstanceOf(EbayReconnectRequiredError);
    expect(fake.getRow()).toMatchObject({ status: "reconnect_required" });
    const updateCall = fake.calls.find((call) => call.action === "update");
    expect(updateCall?.payload).toMatchObject({ status: "reconnect_required" });
    expect(updateCall?.payload).not.toHaveProperty("refresh_token_encrypted");
    expect(updateCall?.filters).toContainEqual({
      op: "neq",
      column: "status",
      value: "disconnected",
    });

    const missingTokenFake = makeConnectionSupabase(
      makeConnectionRow({
        refresh_token_encrypted: null,
        status: "needs_setup",
      }),
    );
    await expect(
      resolveEbaySellerConfigForUser(missingTokenFake.client, USER_ID),
    ).rejects.toBeInstanceOf(EbayReconnectRequiredError);
    expect(missingTokenFake.getRow()).toMatchObject({ status: "reconnect_required" });
  });

  it("uses legacy env fallback only for allowlisted users when no row exists", async () => {
    configureResolvableEbayApp();
    process.env.EBAY_SANDBOX_REFRESH_TOKEN = "legacy-refresh-token";
    process.env.EBAY_SANDBOX_FULFILLMENT_POLICY_ID = "legacy-ful";
    process.env.EBAY_SANDBOX_PAYMENT_POLICY_ID = "legacy-pay";
    process.env.EBAY_SANDBOX_RETURN_POLICY_ID = "legacy-ret";
    process.env.EBAY_SANDBOX_MERCHANT_LOCATION_KEY = "legacy-loc";
    process.env.EBAY_SELLER_USER_IDS = USER_ID;
    const fake = makeConnectionSupabase(null);
    const legacy = await resolveEbaySellerConfigForUser(fake.client, USER_ID);
    expect(legacy.source).toBe("legacy");
    expect(legacy.config).toMatchObject({
      refreshToken: "legacy-refresh-token",
      fulfillmentPolicyId: "legacy-ful",
      paymentPolicyId: "legacy-pay",
      returnPolicyId: "legacy-ret",
      merchantLocationKey: "legacy-loc",
      publishConfigured: true,
    });

    await expect(
      resolveEbaySellerConfigForUser(fake.client, OTHER_USER_ID),
    ).rejects.toBeInstanceOf(EbayNotConnectedError);
    await expect(
      resolveEbaySellerConfigForUser(fake.client, OTHER_USER_ID),
    ).rejects.toMatchObject({ code: "EBAY_NOT_CONNECTED", status: 409 });

    delete process.env.EBAY_SANDBOX_REFRESH_TOKEN;
    await expect(
      resolveEbaySellerConfigForUser(fake.client, USER_ID),
    ).rejects.toBeInstanceOf(EbayNotConnectedError);
  });

  it("marks an active connection reconnect_required only for reconnect-required live call failures", async () => {
    configureResolvableEbayApp();
    const fake = makeConnectionSupabase(makeConnectionRow());
    const reconnectError = new EbayReconnectRequiredError();
    await markEbayReconnectRequiredIfNeeded(fake.client, USER_ID, reconnectError);
    expect(fake.getRow()).toMatchObject({ status: "reconnect_required" });
    const updateCall = fake.calls.find((call) => call.action === "update");
    expect(updateCall?.payload).toMatchObject({ status: "reconnect_required" });
    expect(updateCall?.payload).not.toHaveProperty("refresh_token_encrypted");

    const unrelated = makeConnectionSupabase(makeConnectionRow());
    await markEbayReconnectRequiredIfNeeded(
      unrelated.client,
      USER_ID,
      new Error("network down"),
    );
    expect(unrelated.getRow()).toMatchObject({ status: "connected" });
    expect(unrelated.calls).toHaveLength(0);

    const legacy = makeConnectionSupabase(null);
    await expect(
      markEbayReconnectRequiredIfNeeded(legacy.client, USER_ID, reconnectError),
    ).resolves.toBeUndefined();
  });

  it("resolves the marketplace adapter for a user and requires complete publish setup", async () => {
    configureResolvableEbayApp();
    const incompleteFake = makeConnectionSupabase(
      makeConnectionRow({ payment_policy_id: null }),
    );
    await expect(
      resolveMarketplaceAdapterForUser(incompleteFake.client, USER_ID),
    ).rejects.toBeInstanceOf(EbaySetupIncompleteError);
    await expect(
      resolveMarketplaceAdapterForUser(incompleteFake.client, USER_ID),
    ).rejects.toMatchObject({
      code: "EBAY_SETUP_INCOMPLETE",
      status: 409,
      message: expect.stringContaining("Finish eBay setup in Settings"),
    });

    const completeFake = makeConnectionSupabase(makeConnectionRow());
    const adapter = await resolveMarketplaceAdapterForUser(completeFake.client, {
      id: USER_ID,
    });
    expect(adapter.id).toBe("ebay");
    expect(adapter.configured).toBe(true);

    process.env.EBAY_SANDBOX_REFRESH_TOKEN = "legacy-refresh-token";
    process.env.EBAY_SELLER_USER_IDS = USER_ID;
    const legacyIncomplete = makeConnectionSupabase(null);
    await expect(
      resolveMarketplaceAdapterForUser(legacyIncomplete.client, USER_ID),
    ).rejects.toBeInstanceOf(EbaySetupIncompleteError);
    await expect(
      resolveMarketplaceAdapterForUser(legacyIncomplete.client, USER_ID),
    ).rejects.toThrow("EBAY_SANDBOX_PAYMENT_POLICY_ID");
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
