import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionSummary,
} from "@/features/ebay/connection-types";
import type { EbayAppConfig } from "@/lib/config/server";
import {
  AppError,
  EbayAccountAlreadyLinkedError,
  EbayNotConnectedError,
  EbayReconnectRequiredError,
  ProviderNotConfiguredError,
  ProviderRequestError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import type { EbayConnectionRecord } from "@/server/ebay/connection-store";
import {
  signEbayOAuthState,
  verifyEbayOAuthState,
} from "@/server/ebay/connection-crypto";

const mocks = vi.hoisted(() => ({
  requireServerUser: vi.fn(),
  getEbayAppConfig: vi.fn(),
  getEbayConfig: vi.fn(),
  getAuthorizedEbaySellerUserIds: vi.fn(),
  buildEbayConsentUrl: vi.fn(),
  getEbayConnection: vi.fn(),
  disconnectEbayConnection: vi.fn(),
  completeEbayOAuthConnection: vi.fn(),
  refreshEbayConnectionSetup: vi.fn(),
  saveEbayConnectionSelections: vi.fn(),
  createEbayMerchantLocation: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: vi.fn(async () => undefined),
  };
});

vi.mock("@/lib/supabase/server", () => ({
  requireServerUser: (...args: unknown[]) => mocks.requireServerUser(...args),
}));

vi.mock("@/lib/config/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config/server")>();
  return {
    ...actual,
    getEbayAppConfig: () => mocks.getEbayAppConfig(),
    getEbayConfig: () => mocks.getEbayConfig(),
    getAuthorizedEbaySellerUserIds: () => mocks.getAuthorizedEbaySellerUserIds(),
  };
});

vi.mock("@/server/ebay/oauth", () => ({
  buildEbayConsentUrl: (...args: unknown[]) => mocks.buildEbayConsentUrl(...args),
}));

vi.mock("@/server/ebay/connection-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ebay/connection-store")>();
  return {
    ...actual,
    getEbayConnection: (...args: unknown[]) => mocks.getEbayConnection(...args),
    disconnectEbayConnection: (...args: unknown[]) =>
      mocks.disconnectEbayConnection(...args),
  };
});

vi.mock("@/server/ebay/connection-service", () => ({
  completeEbayOAuthConnection: (...args: unknown[]) =>
    mocks.completeEbayOAuthConnection(...args),
  refreshEbayConnectionSetup: (...args: unknown[]) =>
    mocks.refreshEbayConnectionSetup(...args),
  saveEbayConnectionSelections: (...args: unknown[]) =>
    mocks.saveEbayConnectionSelections(...args),
  createEbayMerchantLocation: (...args: unknown[]) =>
    mocks.createEbayMerchantLocation(...args),
}));

import {
  EBAY_OAUTH_STATE_COOKIE,
  DEFAULT_EBAY_RETURN_TO,
} from "@/app/ebay/callback/callback-params";
import { GET as startGET } from "@/app/api/ebay/oauth/start/route";
import { GET as callbackGET } from "@/app/ebay/callback/route";
import {
  DELETE as connectionDELETE,
  GET as connectionGET,
  PATCH as connectionPATCH,
} from "@/app/api/ebay/connection/route";
import { POST as discoverPOST } from "@/app/api/ebay/connection/discover/route";
import { POST as locationPOST } from "@/app/api/ebay/connection/location/route";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const CLIENT_SECRET = "sandbox-client-secret-value";
const ORIGIN = "https://app.flipkit.example";
const SUPABASE = { __supabase: true };

function makeAppConfig(overrides: Partial<EbayAppConfig> = {}): EbayAppConfig {
  const environmentConfigured = overrides.environmentConfigured ?? true;
  return {
    environment: "sandbox",
    environmentConfigured,
    environmentIssue: environmentConfigured
      ? null
      : "EBAY_API_ENV is required and must be one of: sandbox, production.",
    clientId: "sandbox-client-id",
    clientSecret: CLIENT_SECRET,
    ruName: "sandbox-ru-name",
    marketplaceId: "EBAY_US",
    tradingCompatibilityLevel: "1323",
    researchConfigured: true,
    oauthConfigured: true,
    ...overrides,
  };
}

function makeConnectionRecord(
  overrides: Partial<EbayConnectionRecord> = {},
): EbayConnectionRecord {
  return {
    userId: USER_ID,
    environment: "sandbox",
    status: "connected",
    ebayUserId: "ebay-seller-1",
    ebayUsername: "seller_one",
    refreshTokenEncrypted: "v1.iv.tag.ciphertext-do-not-expose",
    refreshTokenExpiresAt: "2027-01-01T00:00:00.000Z",
    scopes: ["https://api.ebay.com/oauth/api_scope"],
    fulfillmentPolicyId: "ful-1",
    freeShippingFulfillmentPolicyId: "ful-free-1",
    paymentPolicyId: "pay-1",
    returnPolicyId: "ret-1",
    merchantLocationKey: "loc-1",
    merchantLocationName: "Main shelf",
    connectedAt: "2026-12-28T00:00:00.000Z",
    disconnectedAt: null,
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T00:00:00.000Z",
    ...overrides,
  };
}

function makeSummary(
  overrides: Partial<EbayConnectionSummary> = {},
): EbayConnectionSummary {
  return {
    environment: "sandbox",
    status: "connected",
    ebayUserId: "ebay-seller-1",
    ebayUsername: "seller_one",
    scopes: ["https://api.ebay.com/oauth/api_scope"],
    fulfillmentPolicyId: "ful-1",
    freeShippingFulfillmentPolicyId: "ful-free-1",
    paymentPolicyId: "pay-1",
    returnPolicyId: "ret-1",
    merchantLocationKey: "loc-1",
    merchantLocationName: "Main shelf",
    refreshTokenExpiresAt: "2027-01-01T00:00:00.000Z",
    connectedAt: "2026-12-28T00:00:00.000Z",
    disconnectedAt: null,
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T00:00:00.000Z",
    ...overrides,
  };
}

function makeDiscovery(
  summaryOverrides: Partial<EbayConnectionSummary> = {},
  overrides: Partial<EbayConnectionDiscoveryResult> = {},
): EbayConnectionDiscoveryResult {
  const summary = makeSummary(summaryOverrides);
  return {
    summary,
    environment: summary.environment,
    status: summary.status,
    fulfillmentPolicies: [],
    paymentPolicies: [],
    returnPolicies: [],
    locations: [],
    missingFields: [],
    optInPending: false,
    optInActive: false,
    eligibilityMessage: null,
    setupMessage: null,
    ...overrides,
  };
}

function makeState(
  overrides: {
    state?: string;
    userId?: string;
    environment?: "sandbox" | "production";
    returnTo?: string;
    clientSecret?: string;
  } = {},
) {
  const state = overrides.state ?? "oauth-state-123";
  const token = signEbayOAuthState({
    state,
    userId: overrides.userId ?? USER_ID,
    environment: overrides.environment ?? "sandbox",
    returnTo: overrides.returnTo ?? "/settings",
    clientSecret: overrides.clientSecret ?? CLIENT_SECRET,
  });
  return { state, token };
}

function callbackRequest(query: string, cookieToken?: string): NextRequest {
  const headers: Record<string, string> = {};
  if (cookieToken !== undefined) {
    headers.cookie = `${EBAY_OAUTH_STATE_COOKIE}=${cookieToken}`;
  }
  return new NextRequest(`${ORIGIN}/ebay/callback${query ? `?${query}` : ""}`, {
    headers,
  });
}

function jsonRequest(path: string, method: string, body: unknown): Request {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

let infoSpy: ReturnType<typeof vi.spyOn>;

function auditLog(): string {
  return infoSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
}

function expectCookieCleared(response: Response): void {
  const setCookie = response.headers.get("set-cookie") ?? "";
  expect(setCookie).toContain(`${EBAY_OAUTH_STATE_COOKIE}=;`);
  expect(setCookie).toContain("Path=/ebay/callback");
  expect(setCookie.toLowerCase()).toContain("max-age=0");
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "test");
  infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
  mocks.getEbayAppConfig.mockReturnValue(makeAppConfig());
  mocks.getEbayConfig.mockReturnValue({
    environmentConfigured: true,
    refreshToken: null,
  });
  mocks.getAuthorizedEbaySellerUserIds.mockReturnValue([]);
  mocks.buildEbayConsentUrl.mockImplementation((input: { state: string }) => {
    return `https://auth.sandbox.ebay.com/oauth2/authorize?state=${encodeURIComponent(input.state)}`;
  });
  mocks.requireServerUser.mockResolvedValue({
    supabase: SUPABASE,
    user: { id: USER_ID },
  });
  mocks.getEbayConnection.mockResolvedValue(null);
});

afterEach(() => {
  infoSpy.mockRestore();
  vi.unstubAllEnvs();
});

describe("GET /api/ebay/oauth/start", () => {
  it("requires a server-verified user", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const response = await startGET(
      new Request(`${ORIGIN}/api/ebay/oauth/start?next=%2Fsettings`),
    );
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("UNAUTHORIZED");
    expect(mocks.buildEbayConsentUrl).not.toHaveBeenCalled();
  });

  it("redirects to the safe return path with config_missing when app OAuth config is missing", async () => {
    mocks.getEbayAppConfig.mockReturnValue(
      makeAppConfig({ oauthConfigured: false, ruName: null }),
    );
    const response = await startGET(
      new Request(
        `${ORIGIN}/api/ebay/oauth/start?next=${encodeURIComponent("/ebay?tab=active")}`,
      ),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `${ORIGIN}/ebay?tab=active&ebay=config_missing`,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("location")).not.toContain("RUNAME");
  });

  it("falls back to settings for non-allowlisted return paths", async () => {
    mocks.getEbayAppConfig.mockReturnValue(
      makeAppConfig({ oauthConfigured: false, clientId: null }),
    );
    const response = await startGET(
      new Request(
        `${ORIGIN}/api/ebay/oauth/start?next=${encodeURIComponent("https://attacker.example/settings")}`,
      ),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `${ORIGIN}${DEFAULT_EBAY_RETURN_TO}?ebay=config_missing`,
    );
  });

  it("sets a signed HttpOnly callback-scoped state cookie and redirects to eBay", async () => {
    const response = await startGET(
      new Request(`${ORIGIN}/api/ebay/oauth/start?next=%2Febay`),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const location = response.headers.get("location")!;
    const state = new URL(location).searchParams.get("state");
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mocks.buildEbayConsentUrl).toHaveBeenCalledWith({
      appConfig: expect.objectContaining({ environment: "sandbox" }),
      state,
      prompt: "login",
    });

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${EBAY_OAUTH_STATE_COOKIE}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(setCookie.toLowerCase()).toContain("secure");
    expect(setCookie).toContain("Path=/ebay/callback");
    expect(setCookie).toMatch(/Max-Age=600/i);
    const token = new RegExp(`${EBAY_OAUTH_STATE_COOKIE}=([^;]+)`).exec(setCookie)?.[1];
    expect(token).toBeTruthy();
    expect(
      verifyEbayOAuthState(token!, {
        clientSecret: CLIENT_SECRET,
        environment: "sandbox",
        userId: USER_ID,
      }),
    ).toMatchObject({
      state,
      userId: USER_ID,
      environment: "sandbox",
      returnTo: "/ebay",
    });
  });

  it("redirects back with an error outcome when consent URL construction fails", async () => {
    mocks.buildEbayConsentUrl.mockImplementationOnce(() => {
      throw new ProviderRequestError("bad config", 500);
    });
    const response = await startGET(
      new Request(`${ORIGIN}/api/ebay/oauth/start?next=%2Fsettings`),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/settings?ebay=error`);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("GET /ebay/callback", () => {
  it("clears state and redirects with config_missing when app config is unavailable", async () => {
    mocks.getEbayAppConfig.mockReturnValue(
      makeAppConfig({ oauthConfigured: false, clientSecret: null }),
    );
    const { state, token } = makeState();
    const response = await callbackGET(
      callbackRequest(`code=auth-code&state=${state}`, token),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `${ORIGIN}/settings?ebay=config_missing`,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expectCookieCleared(response);
    expect(mocks.completeEbayOAuthConnection).not.toHaveBeenCalled();
  });

  it("clears state and sends unauthenticated callbacks to login with session_expired", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const { state, token } = makeState();
    const response = await callbackGET(
      callbackRequest(`code=auth-code&state=${state}`, token),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `${ORIGIN}/login?next=${encodeURIComponent("/settings?ebay=session_expired")}`,
    );
    expectCookieCleared(response);
    expect(mocks.completeEbayOAuthConnection).not.toHaveBeenCalled();
  });

  it("rejects missing, tampered, or mismatched state cookies", async () => {
    const { state, token } = makeState();
    const cases = [
      callbackRequest(`code=auth-code&state=${state}`),
      callbackRequest(`code=auth-code&state=${state}`, `${token}tampered`),
      callbackRequest("code=auth-code&state=different-state", token),
      callbackRequest("code=auth-code", token),
    ];
    for (const request of cases) {
      const response = await callbackGET(request);
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(
        `${ORIGIN}/settings?ebay=invalid_state`,
      );
      expectCookieCleared(response);
    }
    expect(mocks.completeEbayOAuthConnection).not.toHaveBeenCalled();
  });

  it("handles declined authorization and missing codes with the signed return path", async () => {
    const declinedState = makeState({ returnTo: "/ebay?tab=active" });
    const declined = await callbackGET(
      callbackRequest(
        `error=access_denied&state=${declinedState.state}`,
        declinedState.token,
      ),
    );
    expect(declined.status).toBe(303);
    expect(declined.headers.get("location")).toBe(
      `${ORIGIN}/ebay?tab=active&ebay=declined`,
    );
    expectCookieCleared(declined);

    const missingState = makeState();
    const missing = await callbackGET(
      callbackRequest(`state=${missingState.state}`, missingState.token),
    );
    expect(missing.status).toBe(303);
    expect(missing.headers.get("location")).toBe(`${ORIGIN}/settings?ebay=missing_code`);
    expectCookieCleared(missing);
    expect(mocks.completeEbayOAuthConnection).not.toHaveBeenCalled();
  });

  it("falls back to settings when the signed return path is outside the allowlist", async () => {
    const { state, token } = makeState({ returnTo: "/inventory" });
    const response = await callbackGET(
      callbackRequest(`error=access_denied&state=${state}`, token),
    );
    expect(response.headers.get("location")).toBe(`${ORIGIN}/settings?ebay=declined`);
  });

  it("completes OAuth and redirects with connected when setup is complete", async () => {
    const { state, token } = makeState({ returnTo: "/ebay?tab=active" });
    const discovery = makeDiscovery({ status: "connected" });
    mocks.completeEbayOAuthConnection.mockResolvedValueOnce({
      summary: discovery.summary,
      discovery,
    });
    const response = await callbackGET(
      callbackRequest(`code=auth-code-secret&state=${encodeURIComponent(state)}`, token),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `${ORIGIN}/ebay?tab=active&ebay=connected`,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expectCookieCleared(response);
    expect(mocks.completeEbayOAuthConnection).toHaveBeenCalledWith({
      supabase: SUPABASE,
      userId: USER_ID,
      appConfig: expect.objectContaining({ environment: "sandbox" }),
      code: "auth-code-secret",
    });
    expect(auditLog()).toContain('"event":"ebay.connection.connect"');
    expect(auditLog()).not.toContain("auth-code-secret");
    expect(auditLog()).not.toContain(token);
    expect(auditLog()).not.toContain(USER_ID);
  });

  it("redirects with setup when connection or policy setup is incomplete", async () => {
    const { state, token } = makeState();
    const summary = makeSummary({
      status: "connected",
      merchantLocationKey: null,
    });
    const discovery = makeDiscovery(
      { status: "connected", merchantLocationKey: null },
      { missingFields: ["merchantLocationKey"] },
    );
    mocks.completeEbayOAuthConnection.mockResolvedValueOnce({ summary, discovery });
    const response = await callbackGET(
      callbackRequest(`code=auth-code&state=${state}`, token),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/settings?ebay=setup`);
    expectCookieCleared(response);
  });

  it("maps already-linked and provider failures to safe outcomes and clears state", async () => {
    const linkedState = makeState();
    mocks.completeEbayOAuthConnection.mockRejectedValueOnce(
      new EbayAccountAlreadyLinkedError(),
    );
    const linked = await callbackGET(
      callbackRequest(`code=auth-code&state=${linkedState.state}`, linkedState.token),
    );
    expect(linked.headers.get("location")).toBe(`${ORIGIN}/settings?ebay=already_linked`);
    expectCookieCleared(linked);

    const errorState = makeState();
    mocks.completeEbayOAuthConnection.mockRejectedValueOnce(
      new ProviderRequestError("eBay rejected the code", 400),
    );
    const failed = await callbackGET(
      callbackRequest(`code=bad-code&state=${errorState.state}`, errorState.token),
    );
    expect(failed.status).toBe(303);
    expect(failed.headers.get("location")).toBe(`${ORIGIN}/settings?ebay=error`);
    expectCookieCleared(failed);
    expect(auditLog()).not.toContain("bad-code");
  });
});

describe("GET /api/ebay/connection", () => {
  it("requires authentication", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const response = await connectionGET();
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("UNAUTHORIZED");
    expect(mocks.getEbayConnection).not.toHaveBeenCalled();
  });

  it("reports missing environment configuration without querying connections", async () => {
    mocks.getEbayAppConfig.mockReturnValue(
      makeAppConfig({
        environmentConfigured: false,
        oauthConfigured: false,
        clientId: null,
        clientSecret: null,
        ruName: null,
        researchConfigured: false,
      }),
    );
    const response = await connectionGET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      environment: null,
      appConfigured: false,
      appIssue: "EBAY_API_ENV is required and must be one of: sandbox, production.",
      missingEnvVars: ["EBAY_API_ENV"],
      connection: null,
      legacy: false,
      setupComplete: false,
    });
    expect(mocks.getEbayConnection).not.toHaveBeenCalled();
  });

  it("lists missing app env names when only RuName is absent", async () => {
    mocks.getEbayAppConfig.mockReturnValue(
      makeAppConfig({ oauthConfigured: false, ruName: null }),
    );
    const response = await connectionGET();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      environment: "sandbox",
      appConfigured: false,
      appIssue: null,
      missingEnvVars: ["EBAY_SANDBOX_RUNAME"],
      connection: null,
      legacy: false,
      setupComplete: false,
    });
  });

  it("returns the client-safe connected summary without encrypted internals", async () => {
    const record = makeConnectionRecord();
    mocks.getEbayConnection.mockResolvedValueOnce(record);
    const response = await connectionGET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({
      environment: "sandbox",
      appConfigured: true,
      appIssue: null,
      missingEnvVars: [],
      legacy: false,
      setupComplete: true,
      connection: {
        environment: "sandbox",
        status: "connected",
        ebayUsername: "seller_one",
        fulfillmentPolicyId: "ful-1",
        paymentPolicyId: "pay-1",
        returnPolicyId: "ret-1",
        merchantLocationKey: "loc-1",
      },
    });
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("ciphertext-do-not-expose");
    expect(raw).not.toContain("refreshTokenEncrypted");
    expect(raw).not.toContain("refresh_token_encrypted");
    expect(raw).not.toContain(USER_ID);
  });

  it("reports setupComplete false for needs_setup or disconnected rows and ignores legacy fallback when a row exists", async () => {
    mocks.getEbayConfig.mockReturnValue({
      environmentConfigured: true,
      refreshToken: "legacy-refresh-token",
    });
    mocks.getAuthorizedEbaySellerUserIds.mockReturnValue([USER_ID]);
    mocks.getEbayConnection.mockResolvedValueOnce(
      makeConnectionRecord({
        status: "disconnected",
        refreshTokenEncrypted: null,
        scopes: [],
        fulfillmentPolicyId: null,
        freeShippingFulfillmentPolicyId: null,
        paymentPolicyId: null,
        returnPolicyId: null,
        merchantLocationKey: null,
        merchantLocationName: null,
        disconnectedAt: "2026-12-28T01:00:00.000Z",
      }),
    );
    const response = await connectionGET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.legacy).toBe(false);
    expect(body.setupComplete).toBe(false);
    expect(body.connection.status).toBe("disconnected");
  });

  it("reports legacy eligibility for allowlisted env sellers with no connection row", async () => {
    mocks.getEbayConfig.mockReturnValue({
      environmentConfigured: true,
      refreshToken: "legacy-refresh-token-secret",
    });
    mocks.getAuthorizedEbaySellerUserIds.mockReturnValue([USER_ID]);
    const response = await connectionGET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      environment: "sandbox",
      appConfigured: true,
      connection: null,
      legacy: true,
      setupComplete: false,
    });
    expect(JSON.stringify(body)).not.toContain("legacy-refresh-token-secret");
  });

  it("reports legacy false when the user is not on the seller allowlist", async () => {
    mocks.getEbayConfig.mockReturnValue({
      environmentConfigured: true,
      refreshToken: "legacy-refresh-token-secret",
    });
    mocks.getAuthorizedEbaySellerUserIds.mockReturnValue([OTHER_USER_ID]);
    const response = await connectionGET();
    expect((await response.json()).legacy).toBe(false);
  });
});

describe("PATCH /api/ebay/connection", () => {
  it("requires authentication", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const response = await connectionPATCH(
      jsonRequest("/api/ebay/connection", "PATCH", { paymentPolicyId: "pay-1" }),
    );
    expect(response.status).toBe(401);
    expect(mocks.saveEbayConnectionSelections).not.toHaveBeenCalled();
  });

  it("rejects unknown keys, empty patches, oversized values, and invalid JSON", async () => {
    const bodies: unknown[] = [
      {},
      { unknown: "value" },
      { fulfillmentPolicyId: "x".repeat(129) },
      "{not-json",
    ];
    for (const body of bodies) {
      const response = await connectionPATCH(
        jsonRequest("/api/ebay/connection", "PATCH", body),
      );
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.saveEbayConnectionSelections).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when app credentials are missing", async () => {
    mocks.getEbayAppConfig.mockReturnValue(
      makeAppConfig({ oauthConfigured: false, clientSecret: null }),
    );
    const response = await connectionPATCH(
      jsonRequest("/api/ebay/connection", "PATCH", { paymentPolicyId: "pay-1" }),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.saveEbayConnectionSelections).not.toHaveBeenCalled();
  });

  it("trims and saves selections and returns setup completeness", async () => {
    const summary = makeSummary({ status: "connected" });
    mocks.saveEbayConnectionSelections.mockResolvedValueOnce(summary);
    const appConfig = makeAppConfig();
    const response = await connectionPATCH(
      jsonRequest("/api/ebay/connection", "PATCH", {
        fulfillmentPolicyId: "  ful-1  ",
        paymentPolicyId: "pay-1",
        merchantLocationKey: "loc-1",
        merchantLocationName: "  Main shelf  ",
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      connection: summary,
      setupComplete: true,
    });
    expect(mocks.saveEbayConnectionSelections).toHaveBeenCalledWith({
      supabase: SUPABASE,
      userId: USER_ID,
      appConfig,
      patch: {
        fulfillmentPolicyId: "ful-1",
        paymentPolicyId: "pay-1",
        merchantLocationKey: "loc-1",
        merchantLocationName: "Main shelf",
      },
    });

    mocks.saveEbayConnectionSelections.mockResolvedValueOnce(
      makeSummary({ status: "needs_setup", merchantLocationKey: null }),
    );
    const incomplete = await connectionPATCH(
      jsonRequest("/api/ebay/connection", "PATCH", { merchantLocationKey: null }),
    );
    expect(incomplete.status).toBe(200);
    expect((await incomplete.json()).setupComplete).toBe(false);
  });

  it("maps not-connected and reconnect-required errors to 409", async () => {
    const cases = [
      {
        error: new EbayNotConnectedError(),
        code: "EBAY_NOT_CONNECTED",
      },
      {
        error: new EbayReconnectRequiredError(),
        code: "EBAY_RECONNECT_REQUIRED",
      },
    ];
    for (const testCase of cases) {
      mocks.saveEbayConnectionSelections.mockRejectedValueOnce(testCase.error);
      const response = await connectionPATCH(
        jsonRequest("/api/ebay/connection", "PATCH", { paymentPolicyId: "pay-1" }),
      );
      expect(response.status).toBe(409);
      expect((await response.json()).error.code).toBe(testCase.code);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
});

describe("DELETE /api/ebay/connection", () => {
  it("requires authentication", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const response = await connectionDELETE(
      new Request(`${ORIGIN}/api/ebay/connection`, { method: "DELETE" }),
    );
    expect(response.status).toBe(401);
    expect(mocks.disconnectEbayConnection).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when the eBay environment is not configured", async () => {
    mocks.getEbayAppConfig.mockReturnValue(
      makeAppConfig({
        environmentConfigured: false,
        oauthConfigured: false,
      }),
    );
    const response = await connectionDELETE(
      new Request(`${ORIGIN}/api/ebay/connection`, { method: "DELETE" }),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(mocks.disconnectEbayConnection).not.toHaveBeenCalled();
  });

  it("disconnects the connection and returns the tombstone summary", async () => {
    const record = makeConnectionRecord({
      status: "disconnected",
      refreshTokenEncrypted: null,
      scopes: [],
      fulfillmentPolicyId: null,
      freeShippingFulfillmentPolicyId: null,
      paymentPolicyId: null,
      returnPolicyId: null,
      merchantLocationKey: null,
      merchantLocationName: null,
      disconnectedAt: "2026-12-28T02:00:00.000Z",
    });
    mocks.disconnectEbayConnection.mockResolvedValueOnce(record);
    const response = await connectionDELETE(
      new Request(`${ORIGIN}/api/ebay/connection`, { method: "DELETE" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({
      disconnected: true,
      connection: {
        status: "disconnected",
        disconnectedAt: "2026-12-28T02:00:00.000Z",
      },
    });
    expect(JSON.stringify(body)).not.toContain("refreshTokenEncrypted");
    expect(mocks.disconnectEbayConnection).toHaveBeenCalledWith(
      SUPABASE,
      USER_ID,
      "sandbox",
    );
  });

  it("returns success with a null connection when no row exists", async () => {
    mocks.disconnectEbayConnection.mockResolvedValueOnce(null);
    const response = await connectionDELETE(
      new Request(`${ORIGIN}/api/ebay/connection`, { method: "DELETE" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      disconnected: true,
      connection: null,
    });
  });

  it("returns a safe 500 when disconnecting fails", async () => {
    mocks.disconnectEbayConnection.mockRejectedValueOnce(
      new Error("database unavailable: secret detail"),
    );
    const response = await connectionDELETE(
      new Request(`${ORIGIN}/api/ebay/connection`, { method: "DELETE" }),
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Please try again.",
      },
    });
  });
});

describe("POST /api/ebay/connection/discover", () => {
  it("requires authentication", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const response = await discoverPOST(
      new Request(`${ORIGIN}/api/ebay/connection/discover`, { method: "POST" }),
    );
    expect(response.status).toBe(401);
    expect(mocks.refreshEbayConnectionSetup).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when app credentials are missing", async () => {
    mocks.getEbayAppConfig.mockReturnValue(
      makeAppConfig({ oauthConfigured: false, clientSecret: null }),
    );
    const response = await discoverPOST(
      new Request(`${ORIGIN}/api/ebay/connection/discover`, { method: "POST" }),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.refreshEbayConnectionSetup).not.toHaveBeenCalled();
  });

  it("returns the discovery result directly", async () => {
    const discovery = makeDiscovery(
      { status: "needs_setup" },
      {
        missingFields: ["paymentPolicyId"],
        fulfillmentPolicies: [
          {
            id: "ful-1",
            name: "Default",
            type: "fulfillment",
            description: null,
            freeShipping: false,
          },
        ],
        setupMessage: "Choose a payment policy.",
      },
    );
    mocks.refreshEbayConnectionSetup.mockResolvedValueOnce(discovery);
    const response = await discoverPOST(
      new Request(`${ORIGIN}/api/ebay/connection/discover`, { method: "POST" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(discovery);
    expect(mocks.refreshEbayConnectionSetup).toHaveBeenCalledWith({
      supabase: SUPABASE,
      userId: USER_ID,
      appConfig: expect.objectContaining({ environment: "sandbox" }),
    });
    expect(JSON.stringify(discovery)).not.toContain("refreshTokenEncrypted");
  });

  it("maps not-connected, reconnect-required, and configuration errors", async () => {
    const cases = [
      {
        error: new EbayNotConnectedError(),
        status: 409,
        code: "EBAY_NOT_CONNECTED",
      },
      {
        error: new EbayReconnectRequiredError(),
        status: 409,
        code: "EBAY_RECONNECT_REQUIRED",
      },
      {
        error: new ProviderNotConfiguredError(
          "eBay seller connection is not configured.",
        ),
        status: 503,
        code: "PROVIDER_NOT_CONFIGURED",
      },
    ];
    for (const testCase of cases) {
      mocks.refreshEbayConnectionSetup.mockRejectedValueOnce(testCase.error);
      const response = await discoverPOST(
        new Request(`${ORIGIN}/api/ebay/connection/discover`, { method: "POST" }),
      );
      expect(response.status).toBe(testCase.status);
      expect((await response.json()).error.code).toBe(testCase.code);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
});

describe("POST /api/ebay/connection/location", () => {
  const validAddress = {
    name: "  FlipKit Warehouse  ",
    phone: " 555-0100 ",
    addressLine1: " 123 Main St ",
    addressLine2: " Unit 4 ",
    city: " Austin ",
    stateOrProvince: " TX ",
    postalCode: " 78701 ",
  };

  it("requires authentication", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const response = await locationPOST(
      jsonRequest("/api/ebay/connection/location", "POST", validAddress),
    );
    expect(response.status).toBe(401);
    expect(mocks.createEbayMerchantLocation).not.toHaveBeenCalled();
  });

  it("rejects unknown fields, missing required fields, and invalid JSON", async () => {
    const bodies: unknown[] = [
      { ...validAddress, extra: "nope" },
      { ...validAddress, city: " " },
      { ...validAddress, phone: "5".repeat(41) },
      "{bad-json",
    ];
    for (const body of bodies) {
      const response = await locationPOST(
        jsonRequest("/api/ebay/connection/location", "POST", body),
      );
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.createEbayMerchantLocation).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when app credentials are missing", async () => {
    mocks.getEbayAppConfig.mockReturnValue(
      makeAppConfig({ oauthConfigured: false, clientId: null }),
    );
    const response = await locationPOST(
      jsonRequest("/api/ebay/connection/location", "POST", validAddress),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(mocks.createEbayMerchantLocation).not.toHaveBeenCalled();
  });

  it("trims address fields, defaults country, saves location, and returns discovery", async () => {
    const discovery = makeDiscovery({ status: "connected" });
    mocks.createEbayMerchantLocation.mockResolvedValueOnce(discovery);
    const response = await locationPOST(
      jsonRequest("/api/ebay/connection/location", "POST", validAddress),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(discovery);
    expect(mocks.createEbayMerchantLocation).toHaveBeenCalledWith({
      supabase: SUPABASE,
      userId: USER_ID,
      appConfig: expect.objectContaining({ environment: "sandbox" }),
      address: {
        name: "FlipKit Warehouse",
        phone: "555-0100",
        addressLine1: "123 Main St",
        addressLine2: "Unit 4",
        city: "Austin",
        stateOrProvince: "TX",
        postalCode: "78701",
        country: "US",
      },
    });
    expect(auditLog()).toContain('"event":"ebay.connection.location"');
    expect(auditLog()).not.toContain("555-0100");
    expect(auditLog()).not.toContain("123 Main St");
  });

  it("maps validation and conflict errors from the service", async () => {
    mocks.createEbayMerchantLocation.mockRejectedValueOnce(
      new ValidationError("Merchant location key is invalid."),
    );
    const invalid = await locationPOST(
      jsonRequest("/api/ebay/connection/location", "POST", validAddress),
    );
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.code).toBe("VALIDATION_ERROR");

    mocks.createEbayMerchantLocation.mockRejectedValueOnce(
      new AppError("Location conflict.", {
        code: "EBAY_LOCATION_CONFLICT",
        status: 409,
      }),
    );
    const conflict = await locationPOST(
      jsonRequest("/api/ebay/connection/location", "POST", validAddress),
    );
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe("EBAY_LOCATION_CONFLICT");
    expect(conflict.headers.get("cache-control")).toBe("no-store");
  });
});
