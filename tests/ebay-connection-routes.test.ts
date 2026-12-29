import { beforeEach, describe, expect, it, vi } from "vitest";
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
  ProviderRequestError,
  UnauthorizedError,
} from "@/lib/errors";
import { signEbayOAuthState, verifyEbayOAuthState } from "@/server/ebay/connection";
const mocks = vi.hoisted(() => ({
  requireServerUser: vi.fn(),
  getEbayAppConfig: vi.fn(),
  buildEbayConsentUrl: vi.fn(),
  getEbayConnection: vi.fn(),
  disconnectEbayConnection: vi.fn(),
  completeEbayOAuthConnection: vi.fn(),
  refreshEbayConnectionSetup: vi.fn(),
  saveEbayConnectionSelections: vi.fn(),
  createEbayMerchantLocation: vi.fn(),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => undefined),
}));
vi.mock("@/lib/supabase/server", () => ({ requireServerUser: mocks.requireServerUser }));
vi.mock("@/lib/config/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/server")>()),
  getEbayAppConfig: mocks.getEbayAppConfig,
}));
vi.mock("@/server/ebay/oauth", () => ({
  buildEbayConsentUrl: mocks.buildEbayConsentUrl,
}));
vi.mock("@/server/ebay/connection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/ebay/connection")>()),
  getEbayConnection: mocks.getEbayConnection,
  disconnectEbayConnection: mocks.disconnectEbayConnection,
  completeEbayOAuthConnection: mocks.completeEbayOAuthConnection,
  refreshEbayConnectionSetup: mocks.refreshEbayConnectionSetup,
  saveEbayConnectionSelections: mocks.saveEbayConnectionSelections,
  createEbayMerchantLocation: mocks.createEbayMerchantLocation,
}));
import {
  DEFAULT_EBAY_RETURN_TO,
  EBAY_OAUTH_STATE_COOKIE,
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
const CLIENT_SECRET = "sandbox-client-secret-value";
const ORIGIN = "https://app.flipkit.example";
const SETTINGS_OUTCOME = `${ORIGIN}/settings?ebay=`;
const SUPABASE = { __supabase: true };
function appConfig(overrides: Partial<EbayAppConfig> = {}): EbayAppConfig {
  return {
    environment: "sandbox",
    environmentConfigured: true,
    clientId: "sandbox-client-id",
    clientSecret: CLIENT_SECRET,
    ruName: "sandbox-ru-name",
    oauthConfigured: true,
    ...overrides,
  } as EbayAppConfig;
}
function summary(overrides: Partial<EbayConnectionSummary> = {}): EbayConnectionSummary {
  return {
    environment: "sandbox",
    status: "connected",
    ebayUsername: "seller_one",
    fulfillmentPolicyId: "ful-1",
    paymentPolicyId: "pay-1",
    returnPolicyId: "ret-1",
    merchantLocationKey: "loc-1",
    ...overrides,
  } as EbayConnectionSummary;
}
function discovery(
  connection: Partial<EbayConnectionSummary> = {},
  overrides: Partial<EbayConnectionDiscoveryResult> = {},
): EbayConnectionDiscoveryResult {
  return {
    connection: summary(connection),
    fulfillmentPolicies: [],
    paymentPolicies: [],
    returnPolicies: [],
    locations: [],
    missingFields: [],
    message: null,
    ...overrides,
  };
}
function makeState(returnTo = "/settings") {
  const state = "oauth-state-123";
  const token = signEbayOAuthState({
    state,
    userId: USER_ID,
    environment: "sandbox",
    returnTo,
    clientSecret: CLIENT_SECRET,
  });
  return { state, token };
}
function callbackRequest(query: string, cookieToken?: string): NextRequest {
  const headers =
    cookieToken === undefined
      ? undefined
      : { cookie: `${EBAY_OAUTH_STATE_COOKIE}=${cookieToken}` };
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
const auditLog = () =>
  infoSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
function expectRedirect(res: Response, location: string, cleared = false, status = 303) {
  expect(res.status).toBe(status);
  expect(res.headers.get("location")).toBe(location);
  expect(res.headers.get("cache-control")).toBe("no-store");
  if (!cleared) return;
  const cookie = res.headers.get("set-cookie") ?? "";
  expect(cookie).toContain(`${EBAY_OAUTH_STATE_COOKIE}=;`);
  expect(cookie).toContain("Path=/ebay/callback");
  expect(cookie.toLowerCase()).toContain("max-age=0");
}
const bodyOf = async (promise: Promise<Response>) => (await promise).json();
async function expectCallbackOutcome(
  state: { state: string; token: string },
  query: string,
  expected: string,
) {
  const full = `${query}${query ? "&" : ""}state=${state.state}`;
  expectRedirect(await callbackGET(callbackRequest(full, state.token)), expected, true);
}
async function expectApiError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect((await response.json()).error.code).toBe(code);
}
beforeEach(() => {
  vi.resetAllMocks();
  infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
  mocks.getEbayAppConfig.mockReturnValue(appConfig());
  mocks.buildEbayConsentUrl.mockImplementation(
    (input: { state: string }) =>
      `https://auth.sandbox.ebay.com/oauth2/authorize?state=${input.state}`,
  );
  mocks.requireServerUser.mockResolvedValue({
    supabase: SUPABASE,
    user: { id: USER_ID },
  });
});
describe("OAuth start and callback", () => {
  it("start guards auth/config, sets a signed state cookie, and falls back on errors", async () => {
    const start = (next = "/settings") =>
      startGET(
        new Request(`${ORIGIN}/api/ebay/oauth/start?next=${encodeURIComponent(next)}`),
      );
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const unauth = await start();
    expect(unauth.status).toBe(401);
    expect(mocks.buildEbayConsentUrl).not.toHaveBeenCalled();
    mocks.getEbayAppConfig.mockReturnValue(
      appConfig({ oauthConfigured: false, ruName: null }),
    );
    const allowed = await start("/ebay?tab=active");
    expectRedirect(allowed, `${ORIGIN}/ebay?tab=active&ebay=config_missing`);
    expect(allowed.headers.get("set-cookie")).toBeNull();
    expectRedirect(
      await start("https://attacker.example/settings"),
      `${ORIGIN}${DEFAULT_EBAY_RETURN_TO}?ebay=config_missing`,
    );
    mocks.getEbayAppConfig.mockReturnValue(appConfig());
    const started = await start("/ebay");
    expect(started.status).toBe(302);
    expect(started.headers.get("cache-control")).toBe("no-store");
    const location = started.headers.get("location")!;
    const state = new URL(location).searchParams.get("state");
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mocks.buildEbayConsentUrl).toHaveBeenCalledWith({
      appConfig: expect.objectContaining({ environment: "sandbox" }),
      state,
      prompt: "login",
    });
    const cookie = started.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${EBAY_OAUTH_STATE_COOKIE}=`);
    for (const attr of ["httponly", "samesite=lax", "secure", "path=/ebay/callback"]) {
      expect(cookie.toLowerCase()).toContain(attr);
    }
    expect(cookie).toMatch(/Max-Age=600/i);
    const token = new RegExp(`${EBAY_OAUTH_STATE_COOKIE}=([^;]+)`).exec(cookie)?.[1];
    const verified = verifyEbayOAuthState(token!, {
      clientSecret: CLIENT_SECRET,
      environment: "sandbox",
      userId: USER_ID,
    });
    expect(verified).toMatchObject({ state, returnTo: "/ebay" });
    mocks.buildEbayConsentUrl.mockImplementationOnce(() => {
      throw new ProviderRequestError("bad config", 500);
    });
    expectRedirect(await start(), `${SETTINGS_OUTCOME}error`);
  });
  it("callback clearing state on config/session/state/outcome/error paths", async () => {
    const { state, token } = makeState();
    mocks.getEbayAppConfig.mockReturnValue(
      appConfig({ oauthConfigured: false, clientSecret: null }),
    );
    const configMissing = await callbackGET(
      callbackRequest(`code=auth-code&state=${state}`, token),
    );
    expectRedirect(configMissing, `${SETTINGS_OUTCOME}config_missing`, true);
    expect(configMissing.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    mocks.getEbayAppConfig.mockReturnValue(appConfig());
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    expectRedirect(
      await callbackGET(callbackRequest(`code=auth-code&state=${state}`, token)),
      `${ORIGIN}/login?next=${encodeURIComponent("/settings?ebay=session_expired")}`,
      true,
    );
    for (const req of [
      callbackRequest(`code=auth-code&state=${state}`),
      callbackRequest(`code=auth-code&state=${state}`, `${token}tampered`),
    ]) {
      expectRedirect(await callbackGET(req), `${SETTINGS_OUTCOME}invalid_state`, true);
    }
    for (const [stateValue, query, outcome] of [
      [
        makeState("/ebay?tab=active"),
        "error=access_denied",
        `${ORIGIN}/ebay?tab=active&ebay=declined`,
      ],
      [makeState("/inventory"), "error=invalid<scope>", `${SETTINGS_OUTCOME}error`],
      [makeState(), "", `${SETTINGS_OUTCOME}missing_code`],
    ] as const) {
      await expectCallbackOutcome(stateValue, query, outcome);
    }
    const linked = makeState();
    mocks.completeEbayOAuthConnection.mockRejectedValueOnce(
      new EbayAccountAlreadyLinkedError(),
    );
    await expectCallbackOutcome(
      linked,
      "code=auth-code",
      `${SETTINGS_OUTCOME}already_linked`,
    );
    const ok = makeState("/ebay?tab=active");
    mocks.completeEbayOAuthConnection.mockResolvedValueOnce(discovery());
    await expectCallbackOutcome(
      ok,
      "code=auth-code-secret",
      `${ORIGIN}/ebay?tab=active&ebay=connected`,
    );
    expect(mocks.completeEbayOAuthConnection).toHaveBeenLastCalledWith({
      supabase: SUPABASE,
      userId: USER_ID,
      appConfig: appConfig(),
      code: "auth-code-secret",
    });
    const audited = auditLog();
    expect(audited).toContain('"event":"ebay.connection.connect"');
    expect(audited).not.toContain("auth-code-secret");
    expect(audited).not.toContain(ok.token);
    expect(audited).not.toContain(USER_ID);
    mocks.completeEbayOAuthConnection.mockResolvedValueOnce(
      discovery(
        { status: "connected", merchantLocationKey: null },
        { missingFields: ["merchantLocationKey"] },
      ),
    );
    await expectCallbackOutcome(
      makeState(),
      "code=auth-code",
      `${SETTINGS_OUTCOME}setup`,
    );
    mocks.completeEbayOAuthConnection.mockRejectedValueOnce(
      new ProviderRequestError("rejected", 400),
    );
    await expectCallbackOutcome(makeState(), "code=bad-code", `${SETTINGS_OUTCOME}error`);
    expect(auditLog()).not.toContain("bad-code");
  });
});
describe("connection routes", () => {
  it("GET requires auth and reports config and setup completeness", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    await expectApiError(await connectionGET(), 401, "UNAUTHORIZED");
    expect(mocks.getEbayConnection).not.toHaveBeenCalled();
    mocks.getEbayAppConfig.mockReturnValue(
      appConfig({ environmentConfigured: false, oauthConfigured: false }),
    );
    expect(await bodyOf(connectionGET())).toEqual({
      appConfigured: false,
      environment: null,
      missingEnvVars: ["EBAY_API_ENV"],
      connection: null,
      setupComplete: false,
    });
    expect(mocks.getEbayConnection).not.toHaveBeenCalled();
    mocks.getEbayAppConfig.mockReturnValue(appConfig());
    mocks.getEbayConnection.mockResolvedValueOnce(summary());
    expect(await bodyOf(connectionGET())).toEqual({
      appConfigured: true,
      environment: "sandbox",
      missingEnvVars: [],
      connection: summary(),
      setupComplete: true,
    });
    mocks.getEbayConnection.mockResolvedValueOnce(
      summary({ status: "reconnect_required", merchantLocationKey: null }),
    );
    expect((await bodyOf(connectionGET())).setupComplete).toBe(false);
  });
  it("PATCH requires auth, validates strict patches, fails closed, saves, and maps 409", async () => {
    const patch = (body: unknown) =>
      connectionPATCH(jsonRequest("/api/ebay/connection", "PATCH", body));
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    await expectApiError(await patch({ paymentPolicyId: "p" }), 401, "UNAUTHORIZED");
    for (const body of [
      {},
      { unknown: "value" },
      { fulfillmentPolicyId: "x".repeat(129) },
      "{not-json",
    ]) {
      await expectApiError(await patch(body), 400, "VALIDATION_ERROR");
    }
    mocks.getEbayAppConfig.mockReturnValue(
      appConfig({ oauthConfigured: false, clientSecret: null }),
    );
    await expectApiError(
      await patch({ paymentPolicyId: "p" }),
      503,
      "PROVIDER_NOT_CONFIGURED",
    );
    expect(mocks.saveEbayConnectionSelections).not.toHaveBeenCalled();
    mocks.getEbayAppConfig.mockReturnValue(appConfig());
    const saved = summary();
    mocks.saveEbayConnectionSelections.mockResolvedValueOnce(saved);
    const response = await patch({
      fulfillmentPolicyId: "  ful-1  ",
      paymentPolicyId: "pay-1",
      merchantLocationKey: "loc-1",
      merchantLocationName: "  Main shelf  ",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ connection: saved, setupComplete: true });
    expect(mocks.saveEbayConnectionSelections).toHaveBeenCalledWith(
      expect.objectContaining({
        patch: {
          fulfillmentPolicyId: "ful-1",
          paymentPolicyId: "pay-1",
          merchantLocationKey: "loc-1",
          merchantLocationName: "Main shelf",
        },
      }),
    );
    mocks.saveEbayConnectionSelections.mockRejectedValueOnce(new EbayNotConnectedError());
    await expectApiError(
      await patch({ paymentPolicyId: "p" }),
      409,
      "EBAY_NOT_CONNECTED",
    );
  });
  it("DELETE requires auth/env, returns only disconnected, and maps failures safely", async () => {
    const del = () =>
      connectionDELETE(
        new Request(`${ORIGIN}/api/ebay/connection`, { method: "DELETE" }),
      );
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    expect((await del()).status).toBe(401);
    expect(mocks.disconnectEbayConnection).not.toHaveBeenCalled();
    mocks.getEbayAppConfig.mockReturnValue(
      appConfig({ environmentConfigured: false, oauthConfigured: false }),
    );
    await expectApiError(await del(), 503, "PROVIDER_NOT_CONFIGURED");
    mocks.getEbayAppConfig.mockReturnValue(appConfig());
    mocks.disconnectEbayConnection.mockResolvedValueOnce(
      summary({ status: "disconnected" }),
    );
    const response = await del();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ disconnected: true });
    expect(mocks.disconnectEbayConnection).toHaveBeenCalledWith(
      SUPABASE,
      USER_ID,
      "sandbox",
    );
    mocks.disconnectEbayConnection.mockRejectedValueOnce(new Error("database secret"));
    await expectApiError(await del(), 500, "INTERNAL_ERROR");
  });
  it("discover requires auth/config, returns discovery directly, and maps errors", async () => {
    const req = () =>
      new Request(`${ORIGIN}/api/ebay/connection/discover`, { method: "POST" });
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    await expectApiError(await discoverPOST(req()), 401, "UNAUTHORIZED");
    mocks.getEbayAppConfig.mockReturnValue(
      appConfig({ oauthConfigured: false, clientSecret: null }),
    );
    await expectApiError(await discoverPOST(req()), 503, "PROVIDER_NOT_CONFIGURED");
    mocks.getEbayAppConfig.mockReturnValue(appConfig());
    const result = discovery(
      { status: "needs_setup" },
      {
        missingFields: ["paymentPolicyId"],
        fulfillmentPolicies: [{ id: "ful-1", name: "Default" }],
        message: "Choose a payment policy.",
      },
    );
    mocks.refreshEbayConnectionSetup.mockResolvedValueOnce(result);
    const response = await discoverPOST(req());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
    expect(mocks.refreshEbayConnectionSetup).toHaveBeenCalled();
    for (const [error, code] of [
      [new EbayNotConnectedError(), "EBAY_NOT_CONNECTED"],
      [new EbayReconnectRequiredError(), "EBAY_RECONNECT_REQUIRED"],
    ] as const) {
      mocks.refreshEbayConnectionSetup.mockRejectedValueOnce(error);
      await expectApiError(await discoverPOST(req()), 409, code);
    }
  });
  it("location validates strict address, fails closed, trims, audits safely, maps errors", async () => {
    const valid = {
      name: "  FlipKit Warehouse  ",
      phone: " 555-0100 ",
      addressLine1: " 123 Main St ",
      city: " Austin ",
      stateOrProvince: " TX ",
      postalCode: " 78701 ",
    };
    const post = (body: unknown) =>
      locationPOST(jsonRequest("/api/ebay/connection/location", "POST", body));
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    await expectApiError(await post(valid), 401, "UNAUTHORIZED");
    for (const body of [
      { ...valid, extra: "nope" },
      { ...valid, city: " " },
      { ...valid, phone: "5".repeat(41) },
      "{bad-json",
    ]) {
      await expectApiError(await post(body), 400, "VALIDATION_ERROR");
    }
    mocks.getEbayAppConfig.mockReturnValue(
      appConfig({ oauthConfigured: false, clientId: null }),
    );
    await expectApiError(await post(valid), 503, "PROVIDER_NOT_CONFIGURED");
    expect(mocks.createEbayMerchantLocation).not.toHaveBeenCalled();
    mocks.getEbayAppConfig.mockReturnValue(appConfig());
    const result = discovery();
    mocks.createEbayMerchantLocation.mockResolvedValueOnce(result);
    const response = await post(valid);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
    expect(mocks.createEbayMerchantLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        address: {
          name: "FlipKit Warehouse",
          phone: "555-0100",
          addressLine1: "123 Main St",
          city: "Austin",
          stateOrProvince: "TX",
          postalCode: "78701",
          country: "US",
        },
      }),
    );
    expect(auditLog()).toContain('"event":"ebay.connection.location"');
    expect(auditLog()).not.toContain("555-0100");
    expect(auditLog()).not.toContain("123 Main St");
    mocks.createEbayMerchantLocation.mockRejectedValueOnce(
      new AppError("conflict", { code: "EBAY_LOCATION_CONFLICT", status: 409 }),
    );
    await expectApiError(await post(valid), 409, "EBAY_LOCATION_CONFLICT");
  });
});
