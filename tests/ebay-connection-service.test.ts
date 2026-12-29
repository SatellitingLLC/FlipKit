import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayAppConfig } from "@/lib/config/server";
import {
  AppError,
  EbayNotConnectedError,
  EbayReconnectRequiredError,
  ProviderRequestError,
  ValidationError,
} from "@/lib/errors";
import { EBAY_OAUTH_SCOPES } from "@/server/ebay/client";
import {
  decryptEbayRefreshToken,
  encryptEbayRefreshToken,
} from "@/server/ebay/connection-crypto";
import {
  completeEbayOAuthConnection,
  createEbayMerchantLocation,
  refreshEbayConnectionSetup,
  saveEbayConnectionSelections,
} from "@/server/ebay/connection-service";

const CLIENT_SECRET = "connection-client-secret";
const USER_ID = "11111111-1111-4111-8111-111111111111";

type MockCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
};
type MockResponse = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
};

function stubFetch(handler: (call: MockCall) => MockResponse) {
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
    const mocked = handler(call);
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

function makeConnectionRow(
  appConfig: EbayAppConfig,
  overrides: Record<string, unknown> = {},
) {
  const now = "2026-12-28T00:00:00.000Z";
  return {
    user_id: USER_ID,
    environment: appConfig.environment,
    status: "needs_setup",
    ebay_user_id: "seller_ebay_1",
    ebay_username: "seller_ebay_1",
    refresh_token_encrypted: encryptEbayRefreshToken("stored-refresh-token", {
      userId: USER_ID,
      environment: appConfig.environment,
      clientSecret: appConfig.clientSecret!,
    }),
    refresh_token_expires_at: "2027-06-01T00:00:00.000Z",
    scopes: [...EBAY_OAUTH_SCOPES],
    fulfillment_policy_id: null,
    free_shipping_fulfillment_policy_id: null,
    payment_policy_id: null,
    return_policy_id: null,
    merchant_location_key: null,
    merchant_location_name: null,
    connected_at: now,
    disconnected_at: null,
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
  terminal: "maybeSingle" | "single";
};

function makeConnectionSupabase(initialRow: Record<string, unknown> | null = null) {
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
      if (table !== "ebay_connections") {
        throw new Error(`Unexpected table ${table}`);
      }
      let action: FakeCall["action"] = "select";
      let payload: Record<string, unknown> = {};
      const filters: FakeFilter[] = [];
      const finish = (terminal: FakeCall["terminal"]) => {
        calls.push({ action, payload, filters: [...filters], terminal });
        if (action === "select") {
          return { data: matches(filters) ? { ...state.row } : null, error: null };
        }
        if (action === "update") {
          if (!matches(filters)) return { data: null, error: null };
          state.row = { ...state.row!, ...payload };
          return { data: { ...state.row }, error: null };
        }
        const now = new Date().toISOString();
        const createdAt = state.row?.created_at ?? now;
        state.row = { created_at: createdAt, ...payload };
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
          return finish("maybeSingle");
        },
        async single() {
          return finish("single");
        },
      };
      return builder;
    },
  };
  return {
    client: client as unknown as SupabaseClient,
    calls,
    getRow: () => state.row,
    setRow: (row: Record<string, unknown> | null) => {
      state.row = row ? { ...row } : null;
    },
  };
}

const GET_USER_SUCCESS_XML = `<?xml version="1.0" encoding="utf-8"?>
<GetUserResponse xmlns="urn:ebay:apis:eBLBaseComponents">
  <Ack>Success</Ack>
  <User>
    <UserID>seller_ebay_1</UserID>
    <RegistrationAddress>
      <Name>FlipKit Seller</Name>
      <Street1>123 Main St</Street1>
      <CityName>San Jose</CityName>
      <StateOrProvince>CA</StateOrProvince>
      <PostalCode>95125</PostalCode>
      <Country>US</Country>
      <Phone>555-555-0100</Phone>
    </RegistrationAddress>
  </User>
</GetUserResponse>`;

const GET_USER_FAILURE_XML = `<?xml version="1.0" encoding="utf-8"?>
<GetUserResponse xmlns="urn:ebay:apis:eBLBaseComponents">
  <Ack>Failure</Ack>
  <Errors>
    <LongMessage>Invalid token exchange-access-token for connection-client-secret</LongMessage>
  </Errors>
</GetUserResponse>`;

const DEFAULT_FULFILLMENT_POLICIES = [
  {
    fulfillmentPolicyId: "ful-motors",
    name: "Motors Default Shipping",
    categoryTypes: [{ name: "MOTORS_VEHICLES" }],
    shippingOptions: [
      {
        optionType: "DOMESTIC",
        shippingServices: [{ shippingCost: { value: "0.00", currency: "USD" } }],
      },
    ],
  },
  {
    fulfillmentPolicyId: "ful-intl-free",
    name: "International Free",
    categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
    shippingOptions: [
      {
        optionType: "INTERNATIONAL",
        shippingServices: [{ shippingCost: { value: "0.00", currency: "USD" } }],
      },
    ],
  },
  {
    fulfillmentPolicyId: "ful-other",
    name: "Standard Shipping",
    categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
    shippingOptions: [
      {
        optionType: "DOMESTIC",
        shippingServices: [{ shippingCost: { value: "5.00", currency: "USD" } }],
      },
    ],
  },
  {
    fulfillmentPolicyId: "ful-default",
    name: "Default Shipping",
    description: "Default paid shipping",
    categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
    shippingOptions: [
      {
        optionType: "DOMESTIC",
        shippingServices: [{ shippingCost: { value: "6.50", currency: "USD" } }],
      },
    ],
  },
  {
    fulfillmentPolicyId: "ful-free",
    name: "Free Shipping",
    categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
    shippingOptions: [
      {
        optionType: "DOMESTIC",
        shippingServices: [{ shippingCost: { value: "0.00", currency: "USD" } }],
      },
    ],
  },
  {
    fulfillmentPolicyId: "ful-flag-free",
    name: "Flag Free Shipping",
    categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
    freeShipping: true,
  },
];

const DEFAULT_PAYMENT_POLICIES = [
  { paymentPolicyId: "pay-other", name: "Other Payment" },
  { paymentPolicyId: "pay-default", name: "Default Payment" },
];

const DEFAULT_RETURN_POLICIES = [
  {
    returnPolicyId: "ret-other",
    name: "Other Returns",
    categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
  },
  {
    returnPolicyId: "ret-default",
    name: "Default Returns",
    categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
  },
];

const DEFAULT_LOCATIONS = [
  {
    merchantLocationKey: "loc-disabled",
    name: "Disabled Spot",
    merchantLocationStatus: "DISABLED",
    locationTypes: ["WAREHOUSE"],
  },
  {
    merchantLocationKey: "loc-enabled-store",
    name: "Store Front",
    merchantLocationStatus: "ENABLED",
    locationTypes: ["STORE"],
  },
  {
    merchantLocationKey: "loc-enabled-warehouse",
    name: "Main Warehouse",
    merchantLocationStatus: "ENABLED",
    locationTypes: ["WAREHOUSE"],
  },
  {
    merchantLocationKey: "loc-other-warehouse",
    name: "Overflow Warehouse",
    merchantLocationStatus: "ENABLED",
    locationTypes: ["WAREHOUSE"],
  },
];

type MockOption = MockResponse | ((call: MockCall, calls: MockCall[]) => MockResponse);

type ApiMockOptions = {
  token?: MockOption;
  getUser?: MockOption;
  programs?: MockOption;
  optIn?: MockOption;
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
  if (typeof value === "function") return value(call, calls);
  return value;
}

function createEbayApiMock(options: ApiMockOptions = {}) {
  let recordedCalls: MockCall[] = [];
  const result = stubFetch((call) => {
    const url = new URL(call.url);
    const path = url.pathname;
    if (path === "/identity/v1/oauth2/token") {
      return (
        resolveOption(options.token, call, recordedCalls) ?? {
          status: 200,
          body: { access_token: "user-access-token", expires_in: 7200 },
        }
      );
    }
    if (path === "/ws/api.dll") {
      return (
        resolveOption(options.getUser, call, recordedCalls) ?? {
          status: 200,
          body: GET_USER_SUCCESS_XML,
        }
      );
    }
    if (path === "/sell/account/v1/program/get_opted_in_programs") {
      return (
        resolveOption(options.programs, call, recordedCalls) ?? {
          status: 200,
          body: { programs: [{ programType: "SELLING_POLICY_MANAGEMENT" }] },
        }
      );
    }
    if (path === "/sell/account/v1/program/opt_in") {
      return (
        resolveOption(options.optIn, call, recordedCalls) ?? {
          status: 200,
          body: { programType: "SELLING_POLICY_MANAGEMENT" },
        }
      );
    }
    if (path === "/sell/account/v1/fulfillment_policy") {
      return (
        resolveOption(options.fulfillment, call, recordedCalls) ?? {
          status: 200,
          body: { fulfillmentPolicies: DEFAULT_FULFILLMENT_POLICIES },
        }
      );
    }
    if (path === "/sell/account/v1/payment_policy") {
      return (
        resolveOption(options.payment, call, recordedCalls) ?? {
          status: 200,
          body: { paymentPolicies: DEFAULT_PAYMENT_POLICIES },
        }
      );
    }
    if (path === "/sell/account/v1/return_policy") {
      return (
        resolveOption(options.returnPolicy, call, recordedCalls) ?? {
          status: 200,
          body: { returnPolicies: DEFAULT_RETURN_POLICIES },
        }
      );
    }
    if (path === "/sell/inventory/v1/location" && call.method === "GET") {
      if (Array.isArray(options.locations)) {
        return {
          status: 200,
          body: {
            locations: options.locations,
            total: options.locations.length,
            limit: 100,
            offset: 0,
          },
        };
      }
      return (
        resolveOption(options.locations, call, recordedCalls) ?? {
          status: 200,
          body: {
            locations: DEFAULT_LOCATIONS,
            total: DEFAULT_LOCATIONS.length,
            limit: 100,
            offset: 0,
          },
        }
      );
    }
    if (path.startsWith("/sell/inventory/v1/location/")) {
      if (call.method === "POST") {
        return (
          resolveOption(options.locationCreate, call, recordedCalls) ?? {
            status: 204,
          }
        );
      }
      if (call.method === "GET") {
        return (
          resolveOption(options.locationGet, call, recordedCalls) ?? {
            status: 404,
            body: {},
          }
        );
      }
    }
    throw new Error(`Unexpected fetch: ${call.method} ${call.url}`);
  });
  recordedCalls = result.calls;
  return result;
}

function exchangeTokenResponse(overrides: Record<string, unknown> = {}) {
  return {
    status: 200,
    body: {
      access_token: "exchange-access-token",
      expires_in: 7200,
      refresh_token: "exchange-refresh-token",
      refresh_token_expires_in: 47304000,
      ...overrides,
    },
  };
}

describe("completeEbayOAuthConnection", () => {
  it("exchanges the code, verifies the seller, stores an encrypted token, and runs discovery", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(null);
    const { calls } = createEbayApiMock({ token: exchangeTokenResponse() });

    const result = await completeEbayOAuthConnection({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      code: "callback-code-secret",
    });

    expect(result.summary).toMatchObject({
      environment: "sandbox",
      status: "connected",
      ebayUserId: "seller_ebay_1",
      ebayUsername: "seller_ebay_1",
      fulfillmentPolicyId: "ful-default",
      freeShippingFulfillmentPolicyId: "ful-free",
      paymentPolicyId: "pay-default",
      returnPolicyId: "ret-default",
      merchantLocationKey: "loc-enabled-warehouse",
      merchantLocationName: "Main Warehouse",
      scopes: [...EBAY_OAUTH_SCOPES],
    });
    expect(result.summary.refreshTokenExpiresAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(result.summary.refreshTokenExpiresAt!))).toBe(false);

    expect(result.discovery).toMatchObject({
      status: "connected",
      environment: "sandbox",
      missingFields: [],
      optInPending: false,
      optInActive: true,
      eligibilityMessage: null,
      setupMessage: null,
    });
    expect(result.discovery.fulfillmentPolicies.map((option) => option.id)).toEqual([
      "ful-intl-free",
      "ful-other",
      "ful-default",
      "ful-free",
      "ful-flag-free",
    ]);
    expect(
      result.discovery.fulfillmentPolicies.map((option) => option.freeShipping),
    ).toEqual([false, false, false, true, true]);
    expect(result.discovery.fulfillmentPolicies[2]).toMatchObject({
      id: "ful-default",
      name: "Default Shipping",
      type: "fulfillment",
      description: "Default paid shipping",
      freeShipping: false,
    });
    expect(result.discovery.paymentPolicies.map((option) => option.id)).toEqual([
      "pay-other",
      "pay-default",
    ]);
    expect(result.discovery.returnPolicies.map((option) => option.id)).toEqual([
      "ret-other",
      "ret-default",
    ]);
    expect(result.discovery.locations).toEqual([
      {
        key: "loc-disabled",
        name: "Disabled Spot",
        status: "DISABLED",
        locationTypes: ["WAREHOUSE"],
      },
      {
        key: "loc-enabled-store",
        name: "Store Front",
        status: "ENABLED",
        locationTypes: ["STORE"],
      },
      {
        key: "loc-enabled-warehouse",
        name: "Main Warehouse",
        status: "ENABLED",
        locationTypes: ["WAREHOUSE"],
      },
      {
        key: "loc-other-warehouse",
        name: "Overflow Warehouse",
        status: "ENABLED",
        locationTypes: ["WAREHOUSE"],
      },
    ]);

    const row = supabase.getRow()!;
    expect(row).toMatchObject({
      status: "connected",
      ebay_user_id: "seller_ebay_1",
      ebay_username: "seller_ebay_1",
      fulfillment_policy_id: "ful-default",
      free_shipping_fulfillment_policy_id: "ful-free",
      payment_policy_id: "pay-default",
      return_policy_id: "ret-default",
      merchant_location_key: "loc-enabled-warehouse",
      merchant_location_name: "Main Warehouse",
      scopes: [...EBAY_OAUTH_SCOPES],
    });
    expect(row.refresh_token_encrypted).not.toBe("exchange-refresh-token");
    expect(JSON.stringify(row)).not.toContain("exchange-refresh-token");
    expect(
      decryptEbayRefreshToken(row.refresh_token_encrypted as string, {
        userId: USER_ID,
        environment: "sandbox",
        clientSecret: CLIENT_SECRET,
      }),
    ).toBe("exchange-refresh-token");
    expect(row.refresh_token_expires_at).toBe(result.summary.refreshTokenExpiresAt);
    expect(Number.isNaN(Date.parse(row.refresh_token_expires_at as string))).toBe(false);

    const exchange = calls.find((call) => call.url.includes("/identity/v1/oauth2/token"));
    expect(exchange).toBeDefined();
    expect(exchange!.headers.authorization).toBe(
      `Basic ${Buffer.from(`${appConfig.clientId}:${CLIENT_SECRET}`).toString("base64")}`,
    );
    const exchangeBody = new URLSearchParams(exchange!.body!);
    expect(exchangeBody.get("grant_type")).toBe("authorization_code");
    expect(exchangeBody.get("code")).toBe("callback-code-secret");
    expect(exchangeBody.get("redirect_uri")).toBe("connection-ru-name");

    const getUser = calls.find((call) => call.url.endsWith("/ws/api.dll"));
    expect(getUser?.headers["x-ebay-api-call-name"]).toBe("GetUser");
    expect(getUser?.headers["x-ebay-api-iaf-token"]).toBe("exchange-access-token");

    const policyCalls = calls.filter((call) => call.url.includes("/sell/account/v1/"));
    expect(
      policyCalls.every(
        (call) => call.headers.authorization === "Bearer exchange-access-token",
      ),
    ).toBe(true);
    expect(
      policyCalls
        .filter((call) => call.url.includes("_policy"))
        .every((call) => call.url.includes("marketplace_id=EBAY_US")),
    ).toBe(true);
    expect(
      calls.some(
        (call) => call.method === "POST" && call.url.endsWith("/program/opt_in"),
      ),
    ).toBe(false);
    const locationsCall = calls.find((call) =>
      call.url.includes("/sell/inventory/v1/location?"),
    );
    expect(locationsCall?.url).toContain("limit=100");
    expect(locationsCall?.url).toContain("offset=0");

    for (const spy of [logSpy, warnSpy, errorSpy]) {
      const serialized = JSON.stringify(spy.mock.calls);
      expect(serialized).not.toContain("callback-code-secret");
      expect(serialized).not.toContain("exchange-access-token");
      expect(serialized).not.toContain("exchange-refresh-token");
      expect(serialized).not.toContain(CLIENT_SECRET);
    }
  });

  it("stores pending_opt_in when selling policy enrollment is requested", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(null);
    const { calls } = createEbayApiMock({
      token: exchangeTokenResponse(),
      programs: { status: 200, body: { programs: [] } },
      optIn: { status: 200, body: {} },
    });

    const result = await completeEbayOAuthConnection({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      code: "code-pending",
    });

    expect(result.discovery).toMatchObject({
      status: "pending_opt_in",
      optInPending: true,
      optInActive: false,
      missingFields: [
        "fulfillmentPolicyId",
        "paymentPolicyId",
        "returnPolicyId",
        "merchantLocationKey",
      ],
      eligibilityMessage: null,
      setupMessage: expect.stringContaining("setting up"),
    });
    expect(result.summary.status).toBe("pending_opt_in");
    expect(supabase.getRow()).toMatchObject({
      status: "pending_opt_in",
      ebay_user_id: "seller_ebay_1",
    });
    expect(supabase.getRow()?.refresh_token_encrypted).toBeTruthy();

    const optInCall = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/program/opt_in"),
    );
    expect(optInCall).toBeDefined();
    expect(JSON.parse(optInCall!.body!)).toEqual({
      programType: "SELLING_POLICY_MANAGEMENT",
    });
    expect(calls.some((call) => call.url.includes("/fulfillment_policy"))).toBe(false);
    expect(calls.some((call) => call.url.includes("/sell/inventory/v1/location"))).toBe(
      false,
    );
  });

  it("treats a duplicate opt-in 409 as pending_opt_in without dropping the saved token", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(null);
    createEbayApiMock({
      token: exchangeTokenResponse(),
      programs: { status: 200, body: { programs: [] } },
      optIn: { status: 409, body: { errors: [{ message: "already requested" }] } },
    });
    const result = await completeEbayOAuthConnection({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      code: "code-409",
    });
    expect(result.discovery.status).toBe("pending_opt_in");
    expect(result.discovery.optInPending).toBe(true);
    expect(supabase.getRow()).toMatchObject({
      status: "pending_opt_in",
      ebay_user_id: "seller_ebay_1",
    });
    expect(supabase.getRow()?.refresh_token_encrypted).toBeTruthy();
  });

  it("marks needs_setup with an eligibility message on 20403 while keeping the saved connection", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(null);
    const { calls } = createEbayApiMock({
      token: exchangeTokenResponse(),
      fulfillment: {
        status: 400,
        body: {
          errors: [
            {
              errorId: 20403,
              message: "User is not eligible for Business Policy",
            },
          ],
        },
      },
    });

    const result = await completeEbayOAuthConnection({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      code: "code-20403",
    });

    expect(result.discovery.status).toBe("needs_setup");
    expect(result.discovery.optInActive).toBe(true);
    expect(result.discovery.eligibilityMessage).toContain(
      "not eligible for selling policies",
    );
    expect(result.discovery.setupMessage).toBeNull();
    expect(result.discovery.fulfillmentPolicies).toEqual([]);
    expect(result.discovery.missingFields).toEqual([
      "fulfillmentPolicyId",
      "paymentPolicyId",
      "returnPolicyId",
      "merchantLocationKey",
    ]);
    expect(supabase.getRow()).toMatchObject({
      status: "needs_setup",
      ebay_user_id: "seller_ebay_1",
    });
    expect(supabase.getRow()?.refresh_token_encrypted).toBeTruthy();
    expect(calls.some((call) => call.url.includes("/payment_policy"))).toBe(false);
    expect(calls.some((call) => call.url.includes("/return_policy"))).toBe(false);
    expect(calls.some((call) => call.url.includes("/sell/inventory/v1/location"))).toBe(
      false,
    );
  });

  it("marks needs_setup with a scope message when Account API returns 403", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(null);
    createEbayApiMock({
      token: exchangeTokenResponse(),
      programs: {
        status: 403,
        body: { errors: [{ message: "Insufficient permissions" }] },
      },
    });
    const result = await completeEbayOAuthConnection({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      code: "code-403",
    });
    expect(result.discovery.status).toBe("needs_setup");
    expect(result.discovery.setupMessage).toContain("did not allow access");
    expect(result.discovery.eligibilityMessage).toBeNull();
    expect(supabase.getRow()?.refresh_token_encrypted).toBeTruthy();
  });

  it("saves needs_setup with a safe message when discovery has a transient network failure", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(null);
    createEbayApiMock({
      token: exchangeTokenResponse(),
      programs: {
        status: 500,
        body: { errors: [{ message: "temporary upstream error" }] },
      },
    });
    const result = await completeEbayOAuthConnection({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      code: "code-transient",
    });
    expect(result.discovery.status).toBe("needs_setup");
    expect(result.discovery.setupMessage).toContain("Try refreshing setup");
    expect(result.summary.status).toBe("needs_setup");
    expect(supabase.getRow()).toMatchObject({
      status: "needs_setup",
      ebay_user_id: "seller_ebay_1",
    });
    expect(supabase.getRow()?.refresh_token_encrypted).toBeTruthy();
  });

  it("does not save a connection when GetUser verification fails", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(null);
    createEbayApiMock({
      token: exchangeTokenResponse(),
      getUser: { status: 200, body: GET_USER_FAILURE_XML },
    });
    let caught: unknown;
    try {
      await completeEbayOAuthConnection({
        supabase: supabase.client,
        userId: USER_ID,
        appConfig,
        code: "code-getuser-fail",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ProviderRequestError);
    const message = (caught as Error).message;
    expect(message).toContain("[redacted]");
    expect(message).not.toContain("exchange-access-token");
    expect(message).not.toContain(CLIENT_SECRET);
    expect(message).not.toContain("<GetUserResponse");
    expect(supabase.calls).toHaveLength(0);
    expect(supabase.getRow()).toBeNull();
  });
});

describe("refreshEbayConnectionSetup discovery", () => {
  it("preserves valid existing selections and recomputes connected status", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(
      makeConnectionRow(appConfig, {
        status: "needs_setup",
        fulfillment_policy_id: "ful-other",
        free_shipping_fulfillment_policy_id: "ful-free",
        payment_policy_id: "pay-other",
        return_policy_id: "ret-default",
        merchant_location_key: "loc-enabled-store",
        merchant_location_name: "Store Front",
      }),
    );
    createEbayApiMock();
    const result = await refreshEbayConnectionSetup({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
    });
    expect(result.status).toBe("connected");
    expect(result.summary).toMatchObject({
      status: "connected",
      fulfillmentPolicyId: "ful-other",
      freeShippingFulfillmentPolicyId: "ful-free",
      paymentPolicyId: "pay-other",
      returnPolicyId: "ret-default",
      merchantLocationKey: "loc-enabled-store",
      merchantLocationName: "Store Front",
    });
    expect(result.missingFields).toEqual([]);
    expect(result.setupMessage).toBeNull();
    expect(result.eligibilityMessage).toBeNull();
  });

  it("preserves stored fields and reports needs_setup when policy discovery returns 20403", async () => {
    const appConfig = makeAppConfig();
    const existingRow = makeConnectionRow(appConfig, {
      status: "connected",
      fulfillment_policy_id: "ful-existing",
      payment_policy_id: "pay-existing",
      return_policy_id: "ret-existing",
      merchant_location_key: "loc-existing",
      merchant_location_name: "Existing Shelf",
    });
    const supabase = makeConnectionSupabase(existingRow);
    createEbayApiMock({
      fulfillment: {
        status: 400,
        body: {
          errors: [
            { errorId: 20403, message: "User is not eligible for Business Policy" },
          ],
        },
      },
    });
    const result = await refreshEbayConnectionSetup({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
    });
    expect(result.status).toBe("needs_setup");
    expect(result.optInActive).toBe(true);
    expect(result.eligibilityMessage).toContain("not eligible");
    expect(result.missingFields).toEqual([]);
    expect(result.summary).toMatchObject({
      status: "needs_setup",
      fulfillmentPolicyId: "ful-existing",
      paymentPolicyId: "pay-existing",
      returnPolicyId: "ret-existing",
      merchantLocationKey: "loc-existing",
      merchantLocationName: "Existing Shelf",
    });
    expect(supabase.getRow()).toMatchObject({
      status: "needs_setup",
      fulfillment_policy_id: "ful-existing",
      payment_policy_id: "pay-existing",
      return_policy_id: "ret-existing",
      merchant_location_key: "loc-existing",
      merchant_location_name: "Existing Shelf",
    });
  });

  it("uses a single fulfillment policy as paid and only assigns free shipping when it is free", async () => {
    const nonFreeApp = makeAppConfig();
    const nonFreeSupabase = makeConnectionSupabase(
      makeConnectionRow(nonFreeApp, { status: "needs_setup" }),
    );
    createEbayApiMock({
      fulfillment: {
        status: 200,
        body: {
          fulfillmentPolicies: [
            {
              fulfillmentPolicyId: "only-paid",
              name: "Only Paid",
              shippingOptions: [
                {
                  optionType: "DOMESTIC",
                  shippingServices: [
                    { shippingCost: { value: "4.00", currency: "USD" } },
                  ],
                },
              ],
            },
          ],
        },
      },
    });
    const nonFreeResult = await refreshEbayConnectionSetup({
      supabase: nonFreeSupabase.client,
      userId: USER_ID,
      appConfig: nonFreeApp,
    });
    expect(nonFreeResult.summary).toMatchObject({
      status: "connected",
      fulfillmentPolicyId: "only-paid",
      freeShippingFulfillmentPolicyId: null,
    });

    const freeApp = makeAppConfig();
    const freeSupabase = makeConnectionSupabase(
      makeConnectionRow(freeApp, { status: "needs_setup" }),
    );
    createEbayApiMock({
      fulfillment: {
        status: 200,
        body: {
          fulfillmentPolicies: [
            {
              fulfillmentPolicyId: "only-free",
              name: "Only Free",
              freeShipping: true,
            },
          ],
        },
      },
    });
    const freeResult = await refreshEbayConnectionSetup({
      supabase: freeSupabase.client,
      userId: USER_ID,
      appConfig: freeApp,
    });
    expect(freeResult.summary).toMatchObject({
      status: "connected",
      fulfillmentPolicyId: "only-free",
      freeShippingFulfillmentPolicyId: "only-free",
    });
  });

  it("keeps policy options without categoryTypes and preserves computed defaults", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(
      makeConnectionRow(appConfig, { status: "needs_setup" }),
    );
    createEbayApiMock({
      fulfillment: {
        status: 200,
        body: {
          fulfillmentPolicies: [
            {
              fulfillmentPolicyId: "no-category",
              name: "No Category",
              shippingOptions: [
                {
                  optionType: "DOMESTIC",
                  shippingServices: [
                    { shippingCost: { value: "3.25", currency: "USD" } },
                  ],
                },
              ],
            },
          ],
        },
      },
      payment: {
        status: 200,
        body: { paymentPolicies: [{ paymentPolicyId: "pay-only", name: "Pay Only" }] },
      },
      returnPolicy: {
        status: 200,
        body: {
          returnPolicies: [
            {
              returnPolicyId: "ret-kept",
              name: "Kept Return",
              categoryTypes: [],
            },
          ],
        },
      },
    });
    const result = await refreshEbayConnectionSetup({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
    });
    expect(result.fulfillmentPolicies.map((option) => option.id)).toEqual([
      "no-category",
    ]);
    expect(result.summary).toMatchObject({
      status: "connected",
      fulfillmentPolicyId: "no-category",
      freeShippingFulfillmentPolicyId: null,
      paymentPolicyId: "pay-only",
      returnPolicyId: "ret-kept",
    });
  });

  it("maps invalid_grant during refresh to EbayReconnectRequiredError and keeps the stored token", async () => {
    const appConfig = makeAppConfig();
    const row = makeConnectionRow(appConfig, { status: "connected" });
    const originalCiphertext = row.refresh_token_encrypted;
    const supabase = makeConnectionSupabase(row);
    const { calls } = createEbayApiMock({
      token: {
        status: 400,
        body: {
          error: "invalid_grant",
          error_description: "refresh token expired secret",
        },
      },
    });
    await expect(
      refreshEbayConnectionSetup({
        supabase: supabase.client,
        userId: USER_ID,
        appConfig,
      }),
    ).rejects.toBeInstanceOf(EbayReconnectRequiredError);
    expect(supabase.getRow()).toMatchObject({
      status: "reconnect_required",
      refresh_token_encrypted: originalCiphertext,
    });
    expect(calls.some((call) => call.url.includes("/sell/"))).toBe(false);
  });

  it("marks reconnect_required when stored ciphertext cannot be decrypted", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(
      makeConnectionRow(appConfig, {
        status: "connected",
        refresh_token_encrypted: "v1.not-valid-ciphertext",
      }),
    );
    const { fn } = createEbayApiMock();
    await expect(
      refreshEbayConnectionSetup({
        supabase: supabase.client,
        userId: USER_ID,
        appConfig,
      }),
    ).rejects.toBeInstanceOf(EbayReconnectRequiredError);
    expect(fn).not.toHaveBeenCalled();
    expect(supabase.getRow()).toMatchObject({ status: "reconnect_required" });
  });

  it("returns not connected when no connection row exists", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(null);
    await expect(
      refreshEbayConnectionSetup({
        supabase: supabase.client,
        userId: USER_ID,
        appConfig,
      }),
    ).rejects.toBeInstanceOf(EbayNotConnectedError);
  });
});

describe("createEbayMerchantLocation", () => {
  it("validates address inputs before making requests", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(makeConnectionRow(appConfig));
    const { fn } = createEbayApiMock();
    const baseAddress = {
      phone: "555-555-0100",
      addressLine1: "123 Main St",
      city: "San Jose",
      stateOrProvince: "CA",
      postalCode: "95125",
      country: "us",
    };
    await expect(
      createEbayMerchantLocation({
        supabase: supabase.client,
        userId: USER_ID,
        appConfig,
        address: { ...baseAddress, phone: " " },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createEbayMerchantLocation({
        supabase: supabase.client,
        userId: USER_ID,
        appConfig,
        address: { ...baseAddress, merchantLocationKey: "bad key!" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createEbayMerchantLocation({
        supabase: supabase.client,
        userId: USER_ID,
        appConfig,
        address: { ...baseAddress, city: "" },
      }),
    ).rejects.toThrow("City is required");
    expect(fn).not.toHaveBeenCalled();
  });

  it("posts the expected location payload with a generated key and refreshes discovery", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(
      makeConnectionRow(appConfig, {
        status: "needs_setup",
        fulfillment_policy_id: "ful-default",
        payment_policy_id: "pay-default",
        return_policy_id: "ret-default",
      }),
    );
    let createdKey: string | null = null;
    const { calls } = createEbayApiMock({
      locationCreate: (call) => {
        const path = new URL(call.url).pathname;
        createdKey = decodeURIComponent(path.split("/").pop() ?? "");
        return { status: 201, body: {} };
      },
      locations: (_call, calls) => {
        const post = calls.find(
          (candidate) =>
            candidate.method === "POST" &&
            new URL(candidate.url).pathname.startsWith("/sell/inventory/v1/location/"),
        );
        const key =
          createdKey ??
          decodeURIComponent(new URL(post!.url).pathname.split("/").pop() ?? "");
        return {
          status: 200,
          body: {
            locations: [
              {
                merchantLocationKey: key,
                name: "FlipKit Warehouse",
                merchantLocationStatus: "ENABLED",
                locationTypes: ["WAREHOUSE"],
              },
            ],
            total: 1,
            limit: 100,
            offset: 0,
          },
        };
      },
    });
    const result = await createEbayMerchantLocation({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      address: {
        phone: "555-555-0100",
        addressLine1: "123 Main St",
        addressLine2: "Apt 2",
        city: "San Jose",
        stateOrProvince: "CA",
        postalCode: "95125",
        country: "us",
      },
    });

    expect(createdKey).toBeTruthy();
    expect(createdKey!.startsWith("flipkit-")).toBe(true);
    expect(createdKey!.length).toBeLessThanOrEqual(36);
    expect(createdKey).toMatch(/^flipkit-[a-f0-9]+$/);
    const postCall = calls.find(
      (call) =>
        call.method === "POST" &&
        new URL(call.url).pathname.startsWith("/sell/inventory/v1/location/"),
    );
    expect(postCall).toBeDefined();
    expect(new URL(postCall!.url).pathname).toBe(
      `/sell/inventory/v1/location/${createdKey}`,
    );
    expect(JSON.parse(postCall!.body!)).toEqual({
      name: "FlipKit Warehouse",
      merchantLocationStatus: "ENABLED",
      locationTypes: ["WAREHOUSE"],
      phone: "555-555-0100",
      location: {
        address: {
          addressLine1: "123 Main St",
          addressLine2: "Apt 2",
          city: "San Jose",
          stateOrProvince: "CA",
          postalCode: "95125",
          country: "US",
        },
      },
    });
    expect(result.status).toBe("connected");
    expect(result.summary).toMatchObject({
      status: "connected",
      merchantLocationKey: createdKey,
      merchantLocationName: "FlipKit Warehouse",
      fulfillmentPolicyId: "ful-default",
      paymentPolicyId: "pay-default",
      returnPolicyId: "ret-default",
    });
    expect(supabase.getRow()).toMatchObject({
      status: "connected",
      merchant_location_key: createdKey,
      merchant_location_name: "FlipKit Warehouse",
    });
  });

  it("treats a 409 as success when the existing location matches, and rejects mismatches safely", async () => {
    const appConfig = makeAppConfig();
    const address = {
      name: "Back Room",
      merchantLocationKey: "back-room",
      phone: "555-555-0100",
      addressLine1: "123 Main St",
      city: "San Jose",
      stateOrProvince: "CA",
      postalCode: "95125",
      country: "US",
    };
    const existingLocation = {
      merchantLocationKey: "back-room",
      name: "Back Room",
      merchantLocationStatus: "ENABLED",
      locationTypes: ["WAREHOUSE"],
      location: {
        address: {
          addressLine1: "123 Main St",
          city: "San Jose",
          stateOrProvince: "CA",
          postalCode: "95125",
          country: "US",
        },
      },
    };
    const matchingSupabase = makeConnectionSupabase(
      makeConnectionRow(appConfig, {
        status: "needs_setup",
        fulfillment_policy_id: "ful-default",
        payment_policy_id: "pay-default",
        return_policy_id: "ret-default",
      }),
    );
    createEbayApiMock({
      locationCreate: { status: 409, body: { errors: [{ message: "exists" }] } },
      locationGet: { status: 200, body: existingLocation },
      locations: [
        {
          merchantLocationKey: "back-room",
          name: "Back Room",
          merchantLocationStatus: "ENABLED",
          locationTypes: ["WAREHOUSE"],
        },
      ],
    });
    const matched = await createEbayMerchantLocation({
      supabase: matchingSupabase.client,
      userId: USER_ID,
      appConfig,
      address,
    });
    expect(matched.status).toBe("connected");
    expect(matched.summary.merchantLocationKey).toBe("back-room");
    expect(matchingSupabase.getRow()).toMatchObject({
      status: "connected",
      merchant_location_key: "back-room",
      merchant_location_name: "Back Room",
    });

    const mismatchApp = makeAppConfig();
    const mismatchRow = makeConnectionRow(mismatchApp, {
      status: "needs_setup",
      fulfillment_policy_id: "ful-default",
      payment_policy_id: "pay-default",
      return_policy_id: "ret-default",
    });
    const mismatchSupabase = makeConnectionSupabase(mismatchRow);
    createEbayApiMock({
      locationCreate: { status: 409, body: { errors: [{ message: "exists" }] } },
      locationGet: {
        status: 200,
        body: {
          ...existingLocation,
          name: "Different Location",
          location: {
            address: { ...existingLocation.location.address, city: "Oakland" },
          },
        },
      },
    });
    let caught: unknown;
    try {
      await createEbayMerchantLocation({
        supabase: mismatchSupabase.client,
        userId: USER_ID,
        appConfig: mismatchApp,
        address,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect(caught).toMatchObject({ code: "EBAY_LOCATION_CONFLICT", status: 409 });
    expect(mismatchSupabase.getRow()).toMatchObject({
      merchant_location_key: null,
      merchant_location_name: null,
      status: "needs_setup",
    });
  });

  it("redacts upstream location creation errors and preserves retry status mapping", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(
      makeConnectionRow(appConfig, {
        status: "needs_setup",
        fulfillment_policy_id: "ful-default",
      }),
    );
    createEbayApiMock({
      locationCreate: {
        status: 400,
        body: {
          errors: [
            {
              message: `Invalid address for ${CLIENT_SECRET} with token user-access-token`,
            },
          ],
        },
      },
    });
    let caught: unknown;
    try {
      await createEbayMerchantLocation({
        supabase: supabase.client,
        userId: USER_ID,
        appConfig,
        address: {
          phone: "555-555-0100",
          addressLine1: "123 Main St",
          city: "San Jose",
          stateOrProvince: "CA",
          postalCode: "95125",
          country: "US",
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ProviderRequestError);
    const message = (caught as Error).message;
    expect(message).toContain("location creation failed (400)");
    expect(message).not.toContain(CLIENT_SECRET);
    expect(message).not.toContain("user-access-token");
    expect(message).toContain("[redacted]");
  });
});

describe("saveEbayConnectionSelections", () => {
  it("whitelists patch fields, recomputes status, and does not call eBay", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(
      makeConnectionRow(appConfig, { status: "needs_setup" }),
    );
    const fetchSpy = vi.fn(async () => {
      throw new Error("fetch should not be called");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const summary = await saveEbayConnectionSelections({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      patch: {
        fulfillmentPolicyId: " ful-1 ",
        freeShippingFulfillmentPolicyId: " ful-free-1 ",
        paymentPolicyId: " pay-1 ",
        returnPolicyId: " ret-1 ",
        merchantLocationKey: " loc-1 ",
        merchantLocationName: " Main Shelf ",
        ...({
          status: "disconnected",
          refreshTokenEncrypted: "attacker",
          userId: "attacker",
          environment: "production",
        } as Record<string, unknown>),
      },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(summary).toMatchObject({
      status: "connected",
      fulfillmentPolicyId: "ful-1",
      freeShippingFulfillmentPolicyId: "ful-free-1",
      paymentPolicyId: "pay-1",
      returnPolicyId: "ret-1",
      merchantLocationKey: "loc-1",
      merchantLocationName: "Main Shelf",
    });
    const updateCall = supabase.calls.find((call) => call.action === "update");
    expect(updateCall?.payload).toMatchObject({
      status: "connected",
      fulfillment_policy_id: "ful-1",
      free_shipping_fulfillment_policy_id: "ful-free-1",
      payment_policy_id: "pay-1",
      return_policy_id: "ret-1",
      merchant_location_key: "loc-1",
      merchant_location_name: "Main Shelf",
    });
    const serialized = JSON.stringify(updateCall?.payload);
    expect(serialized).not.toContain("attacker");

    const partial = await saveEbayConnectionSelections({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      patch: { paymentPolicyId: null },
    });
    expect(partial.status).toBe("needs_setup");
    expect(partial.paymentPolicyId).toBeNull();

    const changedLocation = await saveEbayConnectionSelections({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      patch: { merchantLocationKey: "loc-2" },
    });
    expect(changedLocation.merchantLocationKey).toBe("loc-2");
    expect(changedLocation.merchantLocationName).toBeNull();
  });

  it("preserves pending_opt_in status when selections are saved", async () => {
    const appConfig = makeAppConfig();
    const supabase = makeConnectionSupabase(
      makeConnectionRow(appConfig, { status: "pending_opt_in" }),
    );
    const summary = await saveEbayConnectionSelections({
      supabase: supabase.client,
      userId: USER_ID,
      appConfig,
      patch: {
        fulfillmentPolicyId: "ful-1",
        paymentPolicyId: "pay-1",
        returnPolicyId: "ret-1",
        merchantLocationKey: "loc-1",
        merchantLocationName: "Main Shelf",
      },
    });
    expect(summary.status).toBe("pending_opt_in");
    expect(summary.merchantLocationKey).toBe("loc-1");
  });

  it("rejects disconnected/reconnect rows and invalid selection values", async () => {
    const appConfig = makeAppConfig();
    const disconnected = makeConnectionSupabase(
      makeConnectionRow(appConfig, {
        status: "disconnected",
        refresh_token_encrypted: null,
      }),
    );
    await expect(
      saveEbayConnectionSelections({
        supabase: disconnected.client,
        userId: USER_ID,
        appConfig,
        patch: { paymentPolicyId: "pay-1" },
      }),
    ).rejects.toBeInstanceOf(EbayNotConnectedError);

    const reconnect = makeConnectionSupabase(
      makeConnectionRow(appConfig, { status: "reconnect_required" }),
    );
    await expect(
      saveEbayConnectionSelections({
        supabase: reconnect.client,
        userId: USER_ID,
        appConfig,
        patch: { paymentPolicyId: "pay-1" },
      }),
    ).rejects.toBeInstanceOf(EbayReconnectRequiredError);

    const active = makeConnectionSupabase(
      makeConnectionRow(appConfig, { status: "needs_setup" }),
    );
    await expect(
      saveEbayConnectionSelections({
        supabase: active.client,
        userId: USER_ID,
        appConfig,
        patch: { paymentPolicyId: 123 as unknown as string },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      saveEbayConnectionSelections({
        supabase: active.client,
        userId: USER_ID,
        appConfig,
        patch: { paymentPolicyId: "x".repeat(129) },
      }),
    ).rejects.toThrow("too long");
  });
});
