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
  ProviderNotConfiguredError,
} from "@/lib/errors";
import { encryptEbayRefreshToken } from "@/server/ebay/connection";
import {
  resolveAiProvider,
  resolveEbaySellerConfigForUser,
  resolveListingProvider,
  resolveListingRevisionProvider,
  resolveMarketplaceAdapterForUser,
  resolveResearchProvider,
} from "@/server/providers";

const EBAY_KEYS = [
  "EBAY_API_ENV",
  "EBAY_MARKETPLACE_ID",
  "EBAY_TRADING_COMPATIBILITY_LEVEL",
  "EBAY_SANDBOX_CLIENT_ID",
  "EBAY_SANDBOX_CLIENT_SECRET",
  "EBAY_SANDBOX_RUNAME",
  "EBAY_PRODUCTION_CLIENT_ID",
  "EBAY_PRODUCTION_CLIENT_SECRET",
  "EBAY_PRODUCTION_RUNAME",
  "EBAY_SELLER_USER_IDS",
  "EBAY_SANDBOX_REFRESH_TOKEN",
  "EBAY_SANDBOX_FULFILLMENT_POLICY_ID",
  "EBAY_SANDBOX_PAYMENT_POLICY_ID",
  "EBAY_SANDBOX_RETURN_POLICY_ID",
  "EBAY_SANDBOX_MERCHANT_LOCATION_KEY",
];
const ENV_KEYS = [
  "AI_PROVIDER",
  "LISTING_PROVIDER",
  "OPENCODE_API_KEY",
  "OPENROUTER_API_KEY",
  "VERCEL_ENV",
  "RESEARCH_PROVIDER",
  "MARKETPLACE_PROVIDER",
  ...EBAY_KEYS,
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
  it("uses OpenCode in non-production and OpenRouter in production without fallback", () => {
    expect(() => resolveAiProvider()).toThrow(ProviderNotConfiguredError);
    expect(() => resolveAiProvider()).toThrow("OPENCODE_API_KEY");
    expect(() => resolveListingProvider()).toThrow("OPENCODE_API_KEY");
    expect(() => resolveListingRevisionProvider()).toThrow(ProviderNotConfiguredError);

    process.env.OPENCODE_API_KEY = "oc_sk_local_provider";
    expect(resolveAiProvider().id).toBe("opencode");
    expect(resolveListingProvider().id).toBe("opencode");
    expect(resolveListingRevisionProvider().id).toBe("opencode");

    vi.stubEnv("NODE_ENV", "production");
    expect(() => resolveAiProvider()).toThrow("Add OPENROUTER_API_KEY");
    process.env.OPENROUTER_API_KEY = "sk-or-v1-production";
    expect(resolveAiProvider().id).toBe("openrouter");
    expect(resolveListingProvider().id).toBe("openrouter");
    const revision = resolveListingRevisionProvider();
    expect(revision.id).toBe("openrouter");
    expect(revision.label).toBe("OpenRouter listing refresh");
  });

  it("rejects invalid provider values and removed selectors", () => {
    process.env.AI_PROVIDER = "invalid";
    expect(() => resolveAiProvider()).toThrow("invalid value");
    process.env.AI_PROVIDER = " Demo ";
    expect(() => resolveAiProvider()).toThrow("invalid value");
    delete process.env.AI_PROVIDER;
    expect(() => resolveAiProvider()).toThrow("AI_PROVIDER is required");

    process.env.RESEARCH_PROVIDER = "demo";
    process.env.MARKETPLACE_PROVIDER = "demo";
    expect(() => resolveResearchProvider()).toThrow("EBAY_SANDBOX_CLIENT_ID");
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
      if (table !== "ebay_connections") throw new Error(`Unexpected table ${table}`);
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
  return { client: client as unknown as SupabaseClient, calls, getRow: () => row };
}

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const TEST_CLIENT_SECRET = "sandbox-super-secret";

function configureEbayApp() {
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
    fulfillment_policy_id: "ful-1",
    free_shipping_fulfillment_policy_id: "free-ship-1",
    payment_policy_id: "pay-1",
    return_policy_id: "ret-1",
    merchant_location_key: "loc-1",
    merchant_location_name: "Main shelf",
    connected_at: "2026-12-28T00:00:00.000Z",
    updated_at: "2026-12-28T00:00:00.000Z",
    ...overrides,
  };
}

describe("eBay seller resolution", () => {
  it("fails closed with 503 when app credentials or environment are missing", async () => {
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
    expect(() => resolveResearchProvider()).toThrow(ProviderNotConfiguredError);
  });

  it("returns runtime config directly from the per-user connection row", async () => {
    configureEbayApp();
    const fake = makeConnectionSupabase(makeConnectionRow());
    const config = await resolveEbaySellerConfigForUser(fake.client, {
      id: USER_ID,
    });
    expect(config).toMatchObject({
      environment: "sandbox",
      clientId: "sandbox-client-id",
      clientSecret: TEST_CLIENT_SECRET,
      refreshToken: "seller-refresh-token",
      fulfillmentPolicyId: "ful-1",
      freeShippingFulfillmentPolicyId: "free-ship-1",
      paymentPolicyId: "pay-1",
      returnPolicyId: "ret-1",
      merchantLocationKey: "loc-1",
      marketplaceId: "EBAY_US",
      tradingCompatibilityLevel: "1323",
    });
    const incomplete = await resolveEbaySellerConfigForUser(
      makeConnectionSupabase(makeConnectionRow({ return_policy_id: null })).client,
      USER_ID,
    );
    expect(incomplete.returnPolicyId).toBeNull();
  });

  it("maps missing, disconnected, reconnect_required, and undecryptable rows to 409", async () => {
    configureEbayApp();
    await expect(
      resolveEbaySellerConfigForUser(makeConnectionSupabase(null).client, USER_ID),
    ).rejects.toBeInstanceOf(EbayNotConnectedError);

    // Legacy deployment-wide seller env vars are ignored.
    process.env.EBAY_SANDBOX_REFRESH_TOKEN = "legacy-refresh-token";
    process.env.EBAY_SELLER_USER_IDS = USER_ID;
    await expect(
      resolveEbaySellerConfigForUser(makeConnectionSupabase(null).client, USER_ID),
    ).rejects.toMatchObject({ code: "EBAY_NOT_CONNECTED", status: 409 });

    const disconnected = makeConnectionSupabase(
      makeConnectionRow({ status: "disconnected", refresh_token_encrypted: null }),
    );
    await expect(
      resolveEbaySellerConfigForUser(disconnected.client, USER_ID),
    ).rejects.toMatchObject({ code: "EBAY_NOT_CONNECTED", status: 409 });

    const reconnect = makeConnectionSupabase(
      makeConnectionRow({ status: "reconnect_required" }),
    );
    await expect(
      resolveEbaySellerConfigForUser(reconnect.client, USER_ID),
    ).rejects.toBeInstanceOf(EbayReconnectRequiredError);

    const wrongUserCiphertext = encryptEbayRefreshToken("other-secret-token", {
      userId: OTHER_USER_ID,
      environment: "sandbox",
      clientSecret: TEST_CLIENT_SECRET,
    });
    const corrupt = makeConnectionSupabase(
      makeConnectionRow({ refresh_token_encrypted: wrongUserCiphertext }),
    );
    await expect(
      resolveEbaySellerConfigForUser(corrupt.client, USER_ID),
    ).rejects.toMatchObject({ code: "EBAY_RECONNECT_REQUIRED", status: 409 });
    expect(corrupt.getRow()).toMatchObject({ status: "reconnect_required" });
    const updateCall = corrupt.calls.find((call) => call.action === "update");
    expect(updateCall?.payload).toMatchObject({ status: "reconnect_required" });
    expect(updateCall?.payload).not.toHaveProperty("refresh_token_encrypted");
  });

  it("requires complete publish setup only when resolving the marketplace adapter", async () => {
    configureEbayApp();
    const incomplete = makeConnectionSupabase(
      makeConnectionRow({ payment_policy_id: null }),
    );
    const config = await resolveEbaySellerConfigForUser(incomplete.client, USER_ID);
    expect(config.fulfillmentPolicyId).toBe("ful-1");
    await expect(
      resolveMarketplaceAdapterForUser(incomplete.client, USER_ID),
    ).rejects.toBeInstanceOf(EbaySetupIncompleteError);
    await expect(
      resolveMarketplaceAdapterForUser(incomplete.client, USER_ID),
    ).rejects.toMatchObject({
      code: "EBAY_SETUP_INCOMPLETE",
      status: 409,
      message: expect.stringContaining("Finish eBay setup in Settings"),
    });

    const complete = makeConnectionSupabase(makeConnectionRow());
    const adapter = await resolveMarketplaceAdapterForUser(complete.client, {
      id: USER_ID,
    });
    expect(adapter.id).toBe("ebay");
    expect(adapter.configured).toBe(true);
  });
});
