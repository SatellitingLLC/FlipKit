import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayAppConfig } from "@/lib/config/server";
import {
  EbayAccountAlreadyLinkedError,
  EbayNotConnectedError,
  EbayReconnectRequiredError,
  ProviderRequestError,
  ValidationError,
} from "@/lib/errors";
import {
  completeEbayOAuthConnection,
  createEbayMerchantLocation,
  decryptEbayRefreshToken,
  disconnectEbayConnection,
  encryptEbayRefreshToken,
  getEbayConnection,
  refreshEbayConnectionSetup,
  saveEbayConnectionSelections,
  signEbayOAuthState,
  verifyEbayOAuthState,
} from "@/server/ebay/connection";

const CLIENT_SECRET = "connection-client-secret";
const USER_ID = "11111111-1111-4111-8111-111111111111";

type MockCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
};
type MockResponse = { status: number; body?: unknown; headers?: Record<string, string> };

function stubFetch(handler: (call: MockCall, calls: MockCall[]) => MockResponse) {
  const calls: MockCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const body =
      typeof init?.body === "string"
        ? init.body
        : init?.body instanceof URLSearchParams
          ? init.body.toString()
          : null;
    const call: MockCall = { url, method: init?.method ?? "GET", headers, body };
    calls.push(call);
    const mocked = handler(call, calls);
    const responseBody =
      mocked.status === 204 || mocked.body === undefined
        ? null
        : typeof mocked.body === "string"
          ? mocked.body
          : JSON.stringify(mocked.body);
    return new Response(responseBody, {
      status: mocked.status,
      headers: mocked.headers,
    });
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let uniqueCounter = 0;
function unique(prefix: string): string {
  uniqueCounter += 1;
  return `${prefix}-${Date.now()}-${uniqueCounter}`;
}

function makeAppConfig(overrides: Partial<EbayAppConfig> = {}): EbayAppConfig {
  return {
    environment: "sandbox",
    environmentConfigured: true,
    environmentIssue: null,
    clientId: unique("connection-client"),
    clientSecret: CLIENT_SECRET,
    ruName: "connection-ru-name",
    marketplaceId: "EBAY_US",
    tradingCompatibilityLevel: "1323",
    researchConfigured: true,
    oauthConfigured: true,
    ...overrides,
  };
}

function makeConnectionRow(overrides: Record<string, unknown> = {}) {
  const now = "2026-12-28T00:00:00.000Z";
  return {
    user_id: USER_ID,
    environment: "sandbox",
    status: "needs_setup",
    ebay_user_id: "seller_ebay_1",
    ebay_username: "seller_ebay_1",
    refresh_token_encrypted: encryptEbayRefreshToken("stored-refresh-token", {
      userId: USER_ID,
      environment: "sandbox",
      clientSecret: CLIENT_SECRET,
    }),
    fulfillment_policy_id: null,
    free_shipping_fulfillment_policy_id: null,
    payment_policy_id: null,
    return_policy_id: null,
    merchant_location_key: null,
    merchant_location_name: null,
    connected_at: now,
    disconnected_at: null,
    scopes: ["https://api.ebay.com/oauth/api_scope"],
    refresh_token_expires_at: "2027-06-01T00:00:00.000Z",
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

type FakeFilter = { op: "eq" | "neq"; column: string; value: unknown };
type FakeCall = {
  action: "select" | "update" | "upsert";
  payload?: Record<string, unknown>;
  filters: FakeFilter[];
};

function makeConnectionSupabase(
  initialRow: Record<string, unknown> | null = null,
  options: { upsertError?: { code?: string; message?: string } } = {},
) {
  const state = { row: initialRow ? { ...initialRow } : null };
  const calls: FakeCall[] = [];
  const matches = (filters: FakeFilter[]): boolean => {
    if (!state.row) return false;
    return filters.every((filter) =>
      filter.op === "eq"
        ? state.row![filter.column] === filter.value
        : state.row![filter.column] !== filter.value,
    );
  };
  const client = {
    from(table: string) {
      if (table !== "ebay_connections") throw new Error(`Unexpected table ${table}`);
      let action: FakeCall["action"] = "select";
      let payload: Record<string, unknown> = {};
      const filters: FakeFilter[] = [];
      const finish = () => {
        calls.push({ action, payload, filters: [...filters] });
        if (action === "select") {
          return { data: matches(filters) ? { ...state.row } : null, error: null };
        }
        if (action === "update") {
          if (!matches(filters)) return { data: null, error: null };
          state.row = { ...state.row!, ...payload };
          return { data: { ...state.row }, error: null };
        }
        if (options.upsertError) return { data: null, error: options.upsertError };
        const now = new Date().toISOString();
        state.row = { created_at: state.row?.created_at ?? now, ...payload };
        return { data: { ...state.row }, error: null };
      };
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
          return finish();
        },
        async single() {
          return finish();
        },
      };
      return builder;
    },
  };
  return {
    client: client as unknown as SupabaseClient,
    calls,
    getRow: () => state.row,
  };
}

const GET_USER_SUCCESS_XML = `<?xml version="1.0" encoding="utf-8"?><GetUserResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Success</Ack><User><UserID>seller_ebay_1</UserID></User></GetUserResponse>`;

const DEFAULT_FULFILLMENT_POLICIES = [
  {
    fulfillmentPolicyId: "ful-motors",
    name: "Motors Shipping",
    categoryTypes: [{ name: "MOTORS_VEHICLES" }],
    shippingOptions: [
      { optionType: "DOMESTIC", shippingServices: [{ shippingCost: { value: "0.00" } }] },
    ],
  },
  {
    fulfillmentPolicyId: "ful-default",
    name: "Default Shipping",
    categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
    shippingOptions: [
      { optionType: "DOMESTIC", shippingServices: [{ shippingCost: { value: "5.00" } }] },
    ],
  },
  {
    fulfillmentPolicyId: "ful-free",
    name: "Free Shipping",
    categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
    shippingOptions: [
      { optionType: "DOMESTIC", shippingServices: [{ shippingCost: { value: "0.00" } }] },
    ],
  },
];
const DEFAULT_PAYMENT_POLICIES = [
  { paymentPolicyId: "pay-other", name: "Other Payment" },
  { paymentPolicyId: "pay-default", name: "Default Payment" },
];
const DEFAULT_RETURN_POLICIES = [
  { returnPolicyId: "ret-other", name: "Other Returns" },
  { returnPolicyId: "ret-default", name: "Default Returns" },
];
const DEFAULT_LOCATIONS = [
  {
    merchantLocationKey: "loc-store",
    name: "Store Front",
    merchantLocationStatus: "ENABLED",
  },
  {
    merchantLocationKey: "loc-default",
    name: "Default Warehouse",
    merchantLocationStatus: "ENABLED",
  },
];

type MockOption = MockResponse | ((call: MockCall, calls: MockCall[]) => MockResponse);
type ApiOverrides = {
  token?: MockOption;
  getUser?: MockOption;
  programs?: MockOption;
  fulfillment?: MockOption;
  payment?: MockOption;
  returnPolicy?: MockOption;
  locations?: MockOption | Array<Record<string, unknown>>;
  locationCreate?: MockOption;
  locationGet?: MockOption;
};

function resolveOption(
  value: MockOption | undefined,
  call: MockCall,
  calls: MockCall[],
): MockResponse | undefined {
  return typeof value === "function" ? value(call, calls) : value;
}

function stubEbayApi(options: ApiOverrides = {}) {
  return stubFetch((call, calls) => {
    const path = new URL(call.url).pathname;
    if (path === "/identity/v1/oauth2/token") {
      return (
        resolveOption(options.token, call, calls) ?? {
          status: 200,
          body: {
            access_token: "user-access-token",
            refresh_token: "exchange-refresh-token",
            expires_in: 7200,
          },
        }
      );
    }
    if (path === "/ws/api.dll") {
      return (
        resolveOption(options.getUser, call, calls) ?? {
          status: 200,
          body: GET_USER_SUCCESS_XML,
        }
      );
    }
    if (path === "/sell/account/v1/program/get_opted_in_programs") {
      return (
        resolveOption(options.programs, call, calls) ?? {
          status: 200,
          body: { programs: [{ programType: "SELLING_POLICY_MANAGEMENT" }] },
        }
      );
    }
    if (path === "/sell/account/v1/fulfillment_policy") {
      return (
        resolveOption(options.fulfillment, call, calls) ?? {
          status: 200,
          body: { fulfillmentPolicies: DEFAULT_FULFILLMENT_POLICIES },
        }
      );
    }
    if (path === "/sell/account/v1/payment_policy") {
      return (
        resolveOption(options.payment, call, calls) ?? {
          status: 200,
          body: { paymentPolicies: DEFAULT_PAYMENT_POLICIES },
        }
      );
    }
    if (path === "/sell/account/v1/return_policy") {
      return (
        resolveOption(options.returnPolicy, call, calls) ?? {
          status: 200,
          body: { returnPolicies: DEFAULT_RETURN_POLICIES },
        }
      );
    }
    if (path === "/sell/inventory/v1/location" && call.method === "GET") {
      if (Array.isArray(options.locations)) {
        return {
          status: 200,
          body: { locations: options.locations, total: options.locations.length },
        };
      }
      return (
        resolveOption(options.locations, call, calls) ?? {
          status: 200,
          body: { locations: DEFAULT_LOCATIONS, total: DEFAULT_LOCATIONS.length },
        }
      );
    }
    if (path.startsWith("/sell/inventory/v1/location/")) {
      if (call.method === "POST") {
        return resolveOption(options.locationCreate, call, calls) ?? { status: 201 };
      }
      return resolveOption(options.locationGet, call, calls) ?? { status: 404, body: {} };
    }
    throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
  });
}

describe("eBay connection crypto", () => {
  const context = {
    userId: USER_ID,
    environment: "sandbox" as const,
    clientSecret: CLIENT_SECRET,
  };

  it("roundtrips AES-256-GCM tokens and binds them to user, environment, and secret", () => {
    const first = encryptEbayRefreshToken("refresh-token-secret", context);
    const second = encryptEbayRefreshToken("refresh-token-secret", context);
    expect(first).not.toBe(second);
    expect(first).not.toContain("refresh-token-secret");
    expect(decryptEbayRefreshToken(first, context)).toBe("refresh-token-secret");

    expect(() =>
      decryptEbayRefreshToken(first, { ...context, userId: "other-user" }),
    ).toThrow("Could not decrypt the eBay refresh token.");
    expect(() =>
      decryptEbayRefreshToken(first, { ...context, environment: "production" }),
    ).toThrow("Could not decrypt the eBay refresh token.");
    expect(() =>
      decryptEbayRefreshToken(first, { ...context, clientSecret: "other-secret" }),
    ).toThrow("Could not decrypt the eBay refresh token.");
    const parts = first.split(".");
    parts[2] = `${parts[2]!.slice(0, -2)}AA`;
    expect(() => decryptEbayRefreshToken(parts.join("."), context)).toThrow();
    expect(() => encryptEbayRefreshToken("   ", context)).toThrow();
    expect(() => encryptEbayRefreshToken("x".repeat(4097), context)).toThrow();
  });

  it("signs and verifies expiring OAuth state bound to user and environment", () => {
    const now = 1_800_000_000_000;
    const token = signEbayOAuthState({
      ...context,
      state: "random-state",
      returnTo: "/settings?tab=ebay",
      nowMs: now,
    });
    const verified = verifyEbayOAuthState(token, {
      clientSecret: CLIENT_SECRET,
      environment: "sandbox",
      userId: USER_ID,
      nowMs: now + 1000,
    });
    expect(verified).toMatchObject({
      state: "random-state",
      returnTo: "/settings?tab=ebay",
      environment: "sandbox",
      userId: USER_ID,
    });
    expect(
      verifyEbayOAuthState(token, {
        clientSecret: CLIENT_SECRET,
        environment: "production",
        userId: USER_ID,
        nowMs: now,
      }),
    ).toBeNull();
    expect(
      verifyEbayOAuthState(token, {
        clientSecret: CLIENT_SECRET,
        environment: "sandbox",
        userId: "other-user",
        nowMs: now,
      }),
    ).toBeNull();
    expect(
      verifyEbayOAuthState(`${token}x`, {
        clientSecret: CLIENT_SECRET,
        environment: "sandbox",
        userId: USER_ID,
        nowMs: now,
      }),
    ).toBeNull();
    expect(
      verifyEbayOAuthState(token, {
        clientSecret: CLIENT_SECRET,
        environment: "sandbox",
        userId: USER_ID,
        nowMs: now + 601_000,
      }),
    ).toBeNull();
    expect(
      verifyEbayOAuthState(token, {
        clientSecret: CLIENT_SECRET,
        environment: "sandbox",
        userId: USER_ID,
        nowMs: now + 601_000,
        clockSkewSeconds: 2,
      }),
    ).not.toBeNull();
    expect(() =>
      signEbayOAuthState({ ...context, state: "s", returnTo: "//evil.example" }),
    ).toThrow("Invalid OAuth state return path.");
    expect(() =>
      signEbayOAuthState({ ...context, state: "s", returnTo: "/ok", ttlSeconds: 4000 }),
    ).toThrow("Invalid OAuth state lifetime.");
  });
});

describe("eBay connection persistence", () => {
  it("loads client-safe summaries and disconnects with a token-less tombstone", async () => {
    const fake = makeConnectionSupabase(
      makeConnectionRow({
        status: "connected",
        fulfillment_policy_id: "ful-default",
        payment_policy_id: "pay-default",
        return_policy_id: "ret-default",
        merchant_location_key: "loc-default",
        merchant_location_name: "Default Warehouse",
      }),
    );
    const summary = await getEbayConnection(fake.client, USER_ID, "sandbox");
    expect(summary).toMatchObject({
      environment: "sandbox",
      status: "connected",
      fulfillmentPolicyId: "ful-default",
      merchantLocationName: "Default Warehouse",
    });
    expect(summary).not.toHaveProperty("refreshTokenEncrypted");
    expect(summary).not.toHaveProperty("userId");
    expect(summary).not.toHaveProperty("scopes");

    const disconnected = await disconnectEbayConnection(fake.client, USER_ID, "sandbox");
    expect(disconnected).toMatchObject({
      status: "disconnected",
      ebayUserId: "seller_ebay_1",
      fulfillmentPolicyId: null,
    });
    expect(fake.getRow()).toMatchObject({
      status: "disconnected",
      refresh_token_encrypted: null,
      fulfillment_policy_id: null,
      merchant_location_key: null,
    });
    expect(typeof fake.getRow()?.disconnected_at).toBe("string");
    expect(
      await getEbayConnection(makeConnectionSupabase(null).client, USER_ID, "sandbox"),
    ).toBeNull();
  });

  it("rejects malformed stored rows defensively", async () => {
    const fake = makeConnectionSupabase(makeConnectionRow({ status: "bogus" }));
    await expect(getEbayConnection(fake.client, USER_ID, "sandbox")).rejects.toThrow(
      "invalid status",
    );
  });
});

describe("eBay OAuth connection completion", () => {
  it("exchanges the code, verifies the seller, encrypts the token, and discovers setup", async () => {
    const appConfig = makeAppConfig();
    const fake = makeConnectionSupabase(null);
    const { calls } = stubEbayApi();

    const result = await completeEbayOAuthConnection({
      supabase: fake.client,
      userId: USER_ID,
      appConfig,
      code: "callback-code-secret",
    });

    expect(result.message).toBeNull();
    expect(result.connection).toMatchObject({
      environment: "sandbox",
      status: "connected",
      ebayUserId: "seller_ebay_1",
      ebayUsername: "seller_ebay_1",
      fulfillmentPolicyId: "ful-default",
      freeShippingFulfillmentPolicyId: "ful-free",
      paymentPolicyId: "pay-default",
      returnPolicyId: "ret-default",
      merchantLocationKey: "loc-default",
      merchantLocationName: "Default Warehouse",
    });
    expect(result.missingFields).toEqual([]);
    expect(result.fulfillmentPolicies).toEqual([
      { id: "ful-default", name: "Default Shipping", freeShipping: false },
      { id: "ful-free", name: "Free Shipping", freeShipping: true },
    ]);
    expect(result.paymentPolicies.map((option) => option.id)).toEqual([
      "pay-other",
      "pay-default",
    ]);
    expect(result.locations).toEqual([
      { key: "loc-store", name: "Store Front" },
      { key: "loc-default", name: "Default Warehouse" },
    ]);
    expect(calls.some((call) => call.url.includes("/program/opt_in"))).toBe(false);
    const tokenExchange = calls.find((call) =>
      call.url.includes("/identity/v1/oauth2/token"),
    );
    expect(new URLSearchParams(tokenExchange!.body!).get("code")).toBe(
      "callback-code-secret",
    );
    const stored = fake.getRow()!;
    expect(stored.refresh_token_encrypted).not.toBeNull();
    expect(stored.refresh_token_encrypted).not.toContain("exchange-refresh-token");
    expect(
      decryptEbayRefreshToken(String(stored.refresh_token_encrypted), {
        userId: USER_ID,
        environment: "sandbox",
        clientSecret: CLIENT_SECRET,
      }),
    ).toBe("exchange-refresh-token");
  });

  it("keeps the saved token and returns needs_setup on 20403 or missing program", async () => {
    for (const programs of [
      {
        status: 400,
        body: {
          errors: [{ errorId: 20403, message: "Not eligible for business policy" }],
        },
      },
      { status: 200, body: { programs: [] } },
    ]) {
      const appConfig = makeAppConfig();
      const fake = makeConnectionSupabase(null);
      stubEbayApi({ programs });
      const result = await completeEbayOAuthConnection({
        supabase: fake.client,
        userId: USER_ID,
        appConfig,
        code: "code-20403",
      });
      expect(result.connection.status).toBe("needs_setup");
      expect(result.message).toContain("selling policies");
      expect(result.missingFields).toEqual([
        "fulfillmentPolicyId",
        "paymentPolicyId",
        "returnPolicyId",
        "merchantLocationKey",
      ]);
      expect(result.connection.ebayUserId).toBe("seller_ebay_1");
      const stored = fake.getRow()!;
      expect(stored.status).toBe("needs_setup");
      expect(stored.refresh_token_encrypted).toBeTruthy();
      expect(
        decryptEbayRefreshToken(String(stored.refresh_token_encrypted), {
          userId: USER_ID,
          environment: "sandbox",
          clientSecret: CLIENT_SECRET,
        }),
      ).toBe("exchange-refresh-token");
    }
  });

  it("never loses a saved token when discovery fails transiently", async () => {
    const fake = makeConnectionSupabase(null);
    stubEbayApi({ programs: { status: 500, body: {} } });
    const result = await completeEbayOAuthConnection({
      supabase: fake.client,
      userId: USER_ID,
      appConfig: makeAppConfig(),
      code: "code-network",
    });
    expect(result.connection.status).toBe("needs_setup");
    expect(result.message).toContain("Could not load your eBay seller setup");
    expect(fake.getRow()?.refresh_token_encrypted).toBeTruthy();
  });

  it("does not save a connection when identity verification fails or seller is already linked", async () => {
    const failedIdentityFake = makeConnectionSupabase(null);
    stubEbayApi({
      getUser: {
        status: 200,
        body: `<GetUserResponse><Ack>Failure</Ack><Errors><LongMessage>Denied</LongMessage></Errors></GetUserResponse>`,
      },
    });
    await expect(
      completeEbayOAuthConnection({
        supabase: failedIdentityFake.client,
        userId: USER_ID,
        appConfig: makeAppConfig(),
        code: "code-bad-identity",
      }),
    ).rejects.toBeInstanceOf(ProviderRequestError);
    expect(failedIdentityFake.getRow()).toBeNull();

    stubEbayApi();
    const linkedFake = makeConnectionSupabase(null, { upsertError: { code: "23505" } });
    await expect(
      completeEbayOAuthConnection({
        supabase: linkedFake.client,
        userId: USER_ID,
        appConfig: makeAppConfig(),
        code: "code-linked",
      }),
    ).rejects.toBeInstanceOf(EbayAccountAlreadyLinkedError);
  });
});

describe("eBay connection discovery and selections", () => {
  it("refreshes setup while preserving valid selections", async () => {
    const fake = makeConnectionSupabase(
      makeConnectionRow({
        payment_policy_id: "pay-other",
        merchant_location_key: "loc-store",
      }),
    );
    stubEbayApi();
    const result = await refreshEbayConnectionSetup({
      supabase: fake.client,
      userId: USER_ID,
      appConfig: makeAppConfig(),
    });
    expect(result.connection.status).toBe("connected");
    expect(result.connection).toMatchObject({
      fulfillmentPolicyId: "ful-default",
      freeShippingFulfillmentPolicyId: "ful-free",
      paymentPolicyId: "pay-other",
      returnPolicyId: "ret-default",
      merchantLocationKey: "loc-store",
      merchantLocationName: "Store Front",
    });
    expect(result.message).toBeNull();
  });

  it("marks reconnect_required on invalid_grant and reports scope failures safely", async () => {
    const invalidGrantFake = makeConnectionSupabase(
      makeConnectionRow({ status: "connected" }),
    );
    stubEbayApi({
      token: { status: 400, body: { error: "invalid_grant" } },
    });
    await expect(
      refreshEbayConnectionSetup({
        supabase: invalidGrantFake.client,
        userId: USER_ID,
        appConfig: makeAppConfig(),
      }),
    ).rejects.toBeInstanceOf(EbayReconnectRequiredError);
    expect(invalidGrantFake.getRow()).toMatchObject({
      status: "reconnect_required",
    });
    expect(invalidGrantFake.getRow()?.refresh_token_encrypted).toBeTruthy();

    const scopeFake = makeConnectionSupabase(
      makeConnectionRow({ status: "needs_setup" }),
    );
    stubEbayApi({ programs: { status: 403, body: {} } });
    const result = await refreshEbayConnectionSetup({
      supabase: scopeFake.client,
      userId: USER_ID,
      appConfig: makeAppConfig(),
    });
    expect(result.connection.status).toBe("needs_setup");
    expect(result.message).toContain("did not allow access");
  });

  it("saves whitelisted selections, recomputes status, and preserves reconnect_required", async () => {
    const fake = makeConnectionSupabase(
      makeConnectionRow({
        status: "connected",
        fulfillment_policy_id: "ful-default",
        payment_policy_id: "pay-default",
        return_policy_id: "ret-default",
        merchant_location_key: "loc-default",
        merchant_location_name: "Default Warehouse",
      }),
    );
    const updated = await saveEbayConnectionSelections({
      supabase: fake.client,
      userId: USER_ID,
      appConfig: makeAppConfig(),
      patch: { returnPolicyId: "ret-other", ignored: "value" } as never,
    });
    expect(updated).toMatchObject({
      status: "connected",
      returnPolicyId: "ret-other",
    });
    const update = fake.calls.find((call) => call.action === "update")!;
    expect(update.payload).toMatchObject({
      status: "connected",
      return_policy_id: "ret-other",
    });
    expect(update.payload).not.toHaveProperty("ignored");

    const incomplete = await saveEbayConnectionSelections({
      supabase: fake.client,
      userId: USER_ID,
      appConfig: makeAppConfig(),
      patch: { merchantLocationKey: "loc-store" },
    });
    expect(incomplete).toMatchObject({
      status: "connected",
      merchantLocationKey: "loc-store",
      merchantLocationName: null,
    });

    const reconnectFake = makeConnectionSupabase(
      makeConnectionRow({
        status: "reconnect_required",
        fulfillment_policy_id: "ful-default",
      }),
    );
    const preserved = await saveEbayConnectionSelections({
      supabase: reconnectFake.client,
      userId: USER_ID,
      appConfig: makeAppConfig(),
      patch: { paymentPolicyId: "pay-default" },
    });
    expect(preserved.status).toBe("reconnect_required");

    await expect(
      saveEbayConnectionSelections({
        supabase: makeConnectionSupabase(
          makeConnectionRow({ status: "disconnected", refresh_token_encrypted: null }),
        ).client,
        userId: USER_ID,
        appConfig: makeAppConfig(),
        patch: {},
      }),
    ).rejects.toBeInstanceOf(EbayNotConnectedError);
    await expect(
      saveEbayConnectionSelections({
        supabase: fake.client,
        userId: USER_ID,
        appConfig: makeAppConfig(),
        patch: { fulfillmentPolicyId: "x".repeat(129) },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("creates a merchant location, handles matching 409, and refreshes setup", async () => {
    const fake = makeConnectionSupabase(
      makeConnectionRow({
        status: "needs_setup",
        fulfillment_policy_id: "ful-default",
        payment_policy_id: "pay-default",
        return_policy_id: "ret-default",
      }),
    );
    const { calls } = stubEbayApi({
      locations: [
        { merchantLocationKey: "loc-new", name: "New Warehouse" },
        ...DEFAULT_LOCATIONS,
      ],
    });
    const result = await createEbayMerchantLocation({
      supabase: fake.client,
      userId: USER_ID,
      appConfig: makeAppConfig(),
      address: {
        merchantLocationKey: "loc-new",
        name: "New Warehouse",
        phone: "555-555-0100",
        addressLine1: "123 Main St",
        city: "San Jose",
        stateOrProvince: "CA",
        postalCode: "95125",
        country: "us",
      },
    });
    expect(result.connection).toMatchObject({
      status: "connected",
      merchantLocationKey: "loc-new",
      merchantLocationName: "New Warehouse",
    });
    const createCall = calls.find(
      (call) => call.method === "POST" && call.url.includes("/location/loc-new"),
    )!;
    expect(JSON.parse(createCall.body!)).toMatchObject({
      name: "New Warehouse",
      merchantLocationStatus: "ENABLED",
      location: {
        address: {
          addressLine1: "123 Main St",
          city: "San Jose",
          stateOrProvince: "CA",
          postalCode: "95125",
          country: "US",
        },
      },
    });

    stubEbayApi({
      locationCreate: { status: 409 },
      locationGet: {
        status: 200,
        body: {
          name: "Existing Warehouse",
          location: {
            address: {
              addressLine1: "123 Main St",
              city: "San Jose",
              stateOrProvince: "CA",
              postalCode: "95125",
              country: "US",
            },
          },
        },
      },
      locations: [{ merchantLocationKey: "loc-existing", name: "Existing Warehouse" }],
    });
    const existing = await createEbayMerchantLocation({
      supabase: makeConnectionSupabase(
        makeConnectionRow({
          status: "needs_setup",
          fulfillment_policy_id: "ful-default",
          payment_policy_id: "pay-default",
          return_policy_id: "ret-default",
        }),
      ).client,
      userId: USER_ID,
      appConfig: makeAppConfig(),
      address: {
        merchantLocationKey: "loc-existing",
        name: "Existing Warehouse",
        phone: "555-555-0100",
        addressLine1: "123 Main St",
        city: "San Jose",
        stateOrProvince: "CA",
        postalCode: "95125",
        country: "US",
      },
    });
    expect(existing.connection.status).toBe("connected");

    stubEbayApi({ locationCreate: { status: 409 }, locationGet: { status: 404 } });
    await expect(
      createEbayMerchantLocation({
        supabase: makeConnectionSupabase(makeConnectionRow()).client,
        userId: USER_ID,
        appConfig: makeAppConfig(),
        address: {
          merchantLocationKey: "loc-conflict",
          name: "Conflict",
          phone: "555-555-0100",
          addressLine1: "1 Other St",
          city: "San Jose",
          stateOrProvince: "CA",
          postalCode: "95125",
          country: "US",
        },
      }),
    ).rejects.toMatchObject({ code: "EBAY_LOCATION_CONFLICT", status: 409 });
  });

  it("validates location address fields before loading a connection or calling eBay", async () => {
    const { fn } = stubEbayApi();
    const fake = makeConnectionSupabase(null);
    await expect(
      createEbayMerchantLocation({
        supabase: fake.client,
        userId: USER_ID,
        appConfig: makeAppConfig(),
        address: {
          phone: "",
          addressLine1: "123 Main St",
          city: "San Jose",
          stateOrProvince: "CA",
          postalCode: "95125",
          country: "US",
        },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(fn).not.toHaveBeenCalled();
    expect(fake.calls).toHaveLength(0);
  });
});
