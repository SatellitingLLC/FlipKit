import { afterEach, describe, expect, it, vi } from "vitest";
import type { EbayAppConfig } from "@/lib/config/server";
import {
  EbayReconnectRequiredError,
  ProviderNotConfiguredError,
  ProviderRequestError,
} from "@/lib/errors";
import {
  EBAY_OAUTH_SCOPES,
  getEbayUserAccessToken,
  type EbayServerConfig,
} from "@/server/ebay/client";
import { buildEbayConsentUrl, exchangeEbayAuthorizationCode } from "@/server/ebay/oauth";
import { getEbayUserIdentity } from "@/server/ebay/trading-client";

type MockCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
};
type MockResponse = { status: number; body?: unknown; headers?: Record<string, string> };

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
    clientId: "app-client-id",
    clientSecret: "app-super-secret",
    ruName: "seller-ru-name",
    marketplaceId: "EBAY_US",
    tradingCompatibilityLevel: "1323",
    researchConfigured: true,
    oauthConfigured: true,
    ...overrides,
  };
}

describe("eBay OAuth consent URL", () => {
  it("uses the environment authorize host, RuName redirect, scopes, and optional prompt", () => {
    const sandbox = new URL(
      buildEbayConsentUrl({
        appConfig: makeAppConfig(),
        state: "state-value/with+special=characters",
      }),
    );
    expect(sandbox.origin + sandbox.pathname).toBe(
      "https://auth.sandbox.ebay.com/oauth2/authorize",
    );
    expect(sandbox.searchParams.get("client_id")).toBe("app-client-id");
    expect(sandbox.searchParams.get("redirect_uri")).toBe("seller-ru-name");
    expect(sandbox.searchParams.get("response_type")).toBe("code");
    expect(sandbox.searchParams.get("scope")).toBe(EBAY_OAUTH_SCOPES.join(" "));
    expect(sandbox.searchParams.get("state")).toBe("state-value/with+special=characters");
    expect(sandbox.searchParams.has("prompt")).toBe(false);

    const production = new URL(
      buildEbayConsentUrl({
        appConfig: makeAppConfig({ environment: "production", ruName: "prod-ru" }),
        state: "state-prod",
        prompt: "login",
      }),
    );
    expect(production.origin + production.pathname).toBe(
      "https://auth.ebay.com/oauth2/authorize",
    );
    expect(production.searchParams.get("redirect_uri")).toBe("prod-ru");
    expect(production.searchParams.get("prompt")).toBe("login");
  });

  it("fails closed with missing app settings named in the error", () => {
    expect(() =>
      buildEbayConsentUrl({
        appConfig: makeAppConfig({ environmentConfigured: false }),
        state: "state",
      }),
    ).toThrow(ProviderNotConfiguredError);
    expect(() =>
      buildEbayConsentUrl({
        appConfig: makeAppConfig({
          clientId: null,
          clientSecret: null,
          ruName: null,
          researchConfigured: false,
          oauthConfigured: false,
        }),
        state: "state",
      }),
    ).toThrow("EBAY_SANDBOX_CLIENT_ID");
    expect(() =>
      buildEbayConsentUrl({ appConfig: makeAppConfig({ ruName: null }), state: "state" }),
    ).toThrow("EBAY_SANDBOX_RUNAME");
    expect(() =>
      buildEbayConsentUrl({ appConfig: makeAppConfig(), state: "  " }),
    ).toThrow(ProviderRequestError);
  });
});

describe("eBay authorization code exchange", () => {
  it("posts form-encoded code exchange with Basic auth and parses tokens", async () => {
    const { calls } = stubFetch(() => ({
      status: 200,
      body: {
        access_token: "access-token-1",
        refresh_token: "refresh-token-1",
        expires_in: 7200,
      },
    }));
    const token = await exchangeEbayAuthorizationCode(makeAppConfig(), " code-1 ");
    expect(token).toEqual({
      accessToken: "access-token-1",
      refreshToken: "refresh-token-1",
      expiresIn: 7200,
    });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe("https://api.sandbox.ebay.com/identity/v1/oauth2/token");
    expect(call.method).toBe("POST");
    expect(call.headers.authorization).toBe(
      `Basic ${Buffer.from("app-client-id:app-super-secret").toString("base64")}`,
    );
    const form = new URLSearchParams(call.body!);
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("code-1");
    expect(form.get("redirect_uri")).toBe("seller-ru-name");
  });

  it("rejects invalid_grant, missing refresh tokens, and invalid codes safely", async () => {
    stubFetch(() => ({
      status: 400,
      body: { error: "invalid_grant", error_description: "code expired secret-code-1" },
    }));
    const invalidGrant = exchangeEbayAuthorizationCode(makeAppConfig(), "secret-code-1");
    await expect(invalidGrant).rejects.toMatchObject({ status: 400 });
    await expect(invalidGrant).rejects.toThrow("rejected the authorization code");
    await expect(invalidGrant).rejects.not.toThrow("secret-code-1");
    await expect(
      exchangeEbayAuthorizationCode(makeAppConfig(), "   "),
    ).rejects.toMatchObject({ status: 400 });

    stubFetch(() => ({ status: 200, body: { access_token: "access-only" } }));
    await expect(
      exchangeEbayAuthorizationCode(makeAppConfig(), "code-no-refresh"),
    ).rejects.toMatchObject({ status: 502 });

    stubFetch(() => ({
      status: 500,
      body: { error: "server_error", error_description: "raw upstream body" },
    }));
    const upstream = exchangeEbayAuthorizationCode(makeAppConfig(), "code-500");
    await expect(upstream).rejects.toMatchObject({ status: 502 });
    await expect(upstream).rejects.not.toThrow("raw upstream body");
  });
});

describe("eBay user access token refresh", () => {
  function makeTokenConfig(clientId: string): EbayServerConfig {
    return {
      environment: "sandbox",
      clientId,
      clientSecret: "refresh-client-secret",
      refreshToken: "ignored-config-token",
      fulfillmentPolicyId: null,
      freeShippingFulfillmentPolicyId: null,
      paymentPolicyId: null,
      returnPolicyId: null,
      merchantLocationKey: null,
      marketplaceId: "EBAY_US",
      tradingCompatibilityLevel: "1323",
    };
  }

  it("throws EbayReconnectRequiredError on invalid_grant for 400 and 401 responses", async () => {
    for (const status of [400, 401]) {
      const clientId = unique(`invalid-grant-${status}`);
      stubFetch(() => ({
        status,
        body: {
          error: "invalid_grant",
          error_description: "refresh token expired: secret-refresh-token",
        },
      }));
      const error = await getEbayUserAccessToken(
        makeTokenConfig(clientId),
        "secret-refresh-token",
      ).catch((caught) => caught);
      expect(error).toBeInstanceOf(EbayReconnectRequiredError);
      expect(error).toMatchObject({ code: "EBAY_RECONNECT_REQUIRED", status: 409 });
      expect((error as Error).message).toContain("Reconnect your eBay seller account");
      expect((error as Error).message).not.toContain("secret-refresh-token");
      expect((error as Error).message).not.toContain("refresh-client-secret");
    }
    stubFetch(() => ({ status: 500, body: { error: "server_error" } }));
    await expect(
      getEbayUserAccessToken(makeTokenConfig(unique("invalid-client-500")), "token"),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("caches by a full refresh-token fingerprint", async () => {
    const clientId = unique("token-cache");
    let requests = 0;
    const { calls } = stubFetch(() => {
      requests += 1;
      return {
        status: 200,
        body: { access_token: `access-token-${requests}`, expires_in: 7200 },
      };
    });
    const config = makeTokenConfig(clientId);
    const tokenA = "seller-refresh-token-aaaa-12345678";
    const tokenB = "seller-refresh-token-bbbb-12345678";
    expect(await getEbayUserAccessToken(config, tokenA)).toBe("access-token-1");
    expect(await getEbayUserAccessToken(config, tokenA)).toBe("access-token-1");
    expect(await getEbayUserAccessToken(config, tokenB)).toBe("access-token-2");
    expect(requests).toBe(2);
    expect(new URLSearchParams(calls[1]!.body!).get("refresh_token")).toBe(tokenB);
  });
});

describe("eBay Trading GetUser identity helper", () => {
  function makeTradingConfig() {
    return {
      environment: "sandbox" as const,
      clientId: "trading-client-id",
      clientSecret: "trading-client-secret",
      refreshToken: "trading-refresh-token",
      fulfillmentPolicyId: null,
      freeShippingFulfillmentPolicyId: null,
      paymentPolicyId: null,
      returnPolicyId: null,
      merchantLocationKey: null,
      marketplaceId: "EBAY_US",
      tradingCompatibilityLevel: "1323",
    };
  }
  const successXml = `<?xml version="1.0"?><GetUserResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Success</Ack><User><UserID>seller_user_1</UserID><RegistrationAddress><Name>Seller Name</Name></RegistrationAddress></User></GetUserResponse>`;

  it("calls Trading GetUser with an explicit access token and extracts UserID", async () => {
    const { calls } = stubFetch(() => ({ status: 200, body: successXml }));
    const identity = await getEbayUserIdentity(
      makeTradingConfig(),
      "explicit-user-access-token",
    );
    expect(identity).toEqual({
      ebayUserId: "seller_user_1",
      ebayUsername: "seller_user_1",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers["x-ebay-api-call-name"]).toBe("GetUser");
    expect(calls[0]!.headers["x-ebay-api-iaf-token"]).toBe("explicit-user-access-token");
  });

  it("redacts tokens/secrets and fails safely when GetUser errors or omits UserID", async () => {
    stubFetch(() => ({
      status: 200,
      body: `<GetUserResponse><Ack>Failure</Ack><Errors><ShortMessage>Invalid token explicit-user-access-token</ShortMessage><LongMessage>Token explicit-user-access-token failed for trading-client-secret</LongMessage></Errors></GetUserResponse>`,
    }));
    const error = await getEbayUserIdentity(
      makeTradingConfig(),
      "explicit-user-access-token",
    ).catch((caught) => caught);
    expect(error).toBeInstanceOf(ProviderRequestError);
    expect((error as Error).message).toContain("[redacted]");
    expect((error as Error).message).not.toContain("explicit-user-access-token");
    expect((error as Error).message).not.toContain("trading-client-secret");

    stubFetch(() => ({
      status: 200,
      body: `<GetUserResponse><Ack>Success</Ack><User></User></GetUserResponse>`,
    }));
    await expect(
      getEbayUserIdentity(makeTradingConfig(), "access-token"),
    ).rejects.toMatchObject({ status: 502 });
  });
});
