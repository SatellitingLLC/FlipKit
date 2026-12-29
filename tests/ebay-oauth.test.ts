import { afterEach, describe, expect, it, vi } from "vitest";
import type { EbayAppConfig } from "@/lib/config/server";
import {
  EbayReconnectRequiredError,
  ProviderNotConfiguredError,
  ProviderRequestError,
} from "@/lib/errors";
import {
  EBAY_OAUTH_SCOPES,
  ebayHosts,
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
  const environmentConfigured = overrides.environmentConfigured ?? true;
  return {
    environment: "sandbox",
    environmentConfigured,
    environmentIssue: environmentConfigured
      ? null
      : "EBAY_API_ENV is required and must be one of: sandbox, production.",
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
  it("uses the environment authorize host, RuName redirect, and required scopes", () => {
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
    expect(sandbox.searchParams.get("scope")).toBe(
      "https://api.ebay.com/oauth/api_scope https://api.ebay.com/oauth/api_scope/sell.inventory https://api.ebay.com/oauth/api_scope/sell.account",
    );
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
    expect(ebayHosts("production").oauthAuthorize).toBe(
      "https://auth.ebay.com/oauth2/authorize",
    );
    expect(ebayHosts("sandbox").oauthAuthorize).toBe(
      "https://auth.sandbox.ebay.com/oauth2/authorize",
    );
  });

  it("fails closed with missing app settings named in the error", () => {
    expect(() =>
      buildEbayConsentUrl({
        appConfig: makeAppConfig({ ruName: null, oauthConfigured: false }),
        state: "state",
      }),
    ).toThrow(ProviderNotConfiguredError);
    expect(() =>
      buildEbayConsentUrl({
        appConfig: makeAppConfig({ ruName: null, oauthConfigured: false }),
        state: "state",
      }),
    ).toThrow("EBAY_SANDBOX_RUNAME");

    expect(() =>
      buildEbayConsentUrl({
        appConfig: makeAppConfig({ clientSecret: null, oauthConfigured: false }),
        state: "state",
      }),
    ).toThrow("EBAY_SANDBOX_CLIENT_SECRET");

    expect(() =>
      buildEbayConsentUrl({
        appConfig: makeAppConfig({ environmentConfigured: false }),
        state: "state",
      }),
    ).toThrow("EBAY_API_ENV");

    expect(() =>
      buildEbayConsentUrl({
        appConfig: makeAppConfig({ ruName: "ru" }),
        state: "   ",
      }),
    ).toThrow("OAuth state");
  });
});

describe("eBay authorization code exchange", () => {
  it("posts form-encoded code exchange with Basic auth and parses tokens", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { calls } = stubFetch(() => ({
      status: 200,
      body: {
        access_token: "oauth-access-token-123",
        expires_in: 7200,
        refresh_token: "oauth-refresh-token-456",
        refresh_token_expires_in: 47304000,
        token_type: "Bearer",
      },
    }));
    const appConfig = makeAppConfig({
      clientSecret: "super-secret-exchange",
      ruName: "my-ru-name",
    });
    const result = await exchangeEbayAuthorizationCode(
      appConfig,
      "auth-code-secret-value",
    );
    expect(result).toEqual({
      accessToken: "oauth-access-token-123",
      refreshToken: "oauth-refresh-token-456",
      expiresIn: 7200,
      refreshTokenExpiresIn: 47304000,
    });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe("https://api.sandbox.ebay.com/identity/v1/oauth2/token");
    expect(call.headers.authorization).toBe(
      `Basic ${Buffer.from("app-client-id:super-secret-exchange").toString("base64")}`,
    );
    expect(call.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    const params = new URLSearchParams(call.body!);
    expect(params.get("grant_type")).toBe("authorization_code");
    expect(params.get("code")).toBe("auth-code-secret-value");
    expect(params.get("redirect_uri")).toBe("my-ru-name");

    for (const spy of [logSpy, warnSpy, errorSpy, infoSpy]) {
      const serialized = JSON.stringify(spy.mock.calls);
      expect(serialized).not.toContain("auth-code-secret-value");
      expect(serialized).not.toContain("oauth-access-token-123");
      expect(serialized).not.toContain("oauth-refresh-token-456");
      expect(serialized).not.toContain("super-secret-exchange");
    }

    const production = stubFetch(() => ({
      status: 200,
      body: {
        access_token: "prod-access",
        refresh_token: "prod-refresh",
      },
    }));
    const prodResult = await exchangeEbayAuthorizationCode(
      makeAppConfig({ environment: "production", ruName: "prod-ru" }),
      "prod-code",
      "explicit-redirect-uri",
    );
    expect(prodResult).toEqual({
      accessToken: "prod-access",
      refreshToken: "prod-refresh",
      expiresIn: 7200,
      refreshTokenExpiresIn: null,
    });
    expect(production.calls[0]!.url).toBe(
      "https://api.ebay.com/identity/v1/oauth2/token",
    );
    expect(new URLSearchParams(production.calls[0]!.body!).get("redirect_uri")).toBe(
      "explicit-redirect-uri",
    );
  });

  it("rejects missing refresh tokens and invalid_grant without leaking raw responses", async () => {
    stubFetch(() => ({
      status: 200,
      body: { access_token: "only-access", expires_in: 7200 },
    }));
    await expect(
      exchangeEbayAuthorizationCode(makeAppConfig(), "code"),
    ).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(exchangeEbayAuthorizationCode(makeAppConfig(), "code")).rejects.toThrow(
      "refresh token",
    );

    stubFetch(() => ({
      status: 400,
      body: {
        error: "invalid_grant",
        error_description: "code secret-code-123 is invalid for super-secret",
      },
    }));
    let invalidGrantError: unknown;
    try {
      await exchangeEbayAuthorizationCode(makeAppConfig(), "secret-code-123");
    } catch (error) {
      invalidGrantError = error;
    }
    expect(invalidGrantError).toBeInstanceOf(ProviderRequestError);
    expect(invalidGrantError).toMatchObject({ status: 400 });
    const message = (invalidGrantError as Error).message;
    expect(message).toContain("Try connecting");
    expect(message).not.toContain("secret-code-123");
    expect(message).not.toContain("super-secret");
    expect(message).not.toContain("invalid_grant");

    stubFetch(() => {
      throw new Error("network down");
    });
    await expect(
      exchangeEbayAuthorizationCode(makeAppConfig(), "code"),
    ).rejects.toMatchObject({ status: 502 });

    await expect(
      exchangeEbayAuthorizationCode(makeAppConfig(), "   "),
    ).rejects.toMatchObject({ status: 400 });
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
      researchConfigured: true,
      listingManagementConfigured: true,
      publishConfigured: false,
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
      let caught: unknown;
      try {
        await getEbayUserAccessToken(makeTokenConfig(clientId), "secret-refresh-token");
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(EbayReconnectRequiredError);
      expect(caught).toMatchObject({
        code: "EBAY_RECONNECT_REQUIRED",
        status: 409,
      });
      const message = (caught as Error).message;
      expect(message).toContain("Reconnect your eBay seller account in Settings");
      expect(message).not.toContain("secret-refresh-token");
      expect(message).not.toContain("refresh-client-secret");
    }

    const clientId = unique("invalid-client-500");
    stubFetch(() => ({
      status: 500,
      body: { error: "server_error", error_description: "raw upstream body" },
    }));
    await expect(
      getEbayUserAccessToken(makeTokenConfig(clientId), "some-refresh-token"),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("caches by a full refresh-token fingerprint so tokens sharing a suffix do not collide", async () => {
    const clientId = unique("token-cache");
    let tokenRequests = 0;
    const { calls } = stubFetch((call) => {
      tokenRequests += 1;
      expect(call.url).toBe("https://api.sandbox.ebay.com/identity/v1/oauth2/token");
      expect(call.method).toBe("POST");
      expect(call.headers.authorization).toBe(
        `Basic ${Buffer.from(`${clientId}:refresh-client-secret`).toString("base64")}`,
      );
      const body = new URLSearchParams(call.body!);
      expect(body.get("grant_type")).toBe("refresh_token");
      return {
        status: 200,
        body: {
          access_token: `access-token-${tokenRequests}`,
          expires_in: 7200,
        },
      };
    });
    const config = makeTokenConfig(clientId);
    const tokenA = "seller-refresh-token-aaaa-12345678";
    const tokenB = "seller-refresh-token-bbbb-12345678";

    const first = await getEbayUserAccessToken(config, tokenA);
    const cached = await getEbayUserAccessToken(config, tokenA);
    expect(first).toBe("access-token-1");
    expect(cached).toBe("access-token-1");
    expect(tokenRequests).toBe(1);

    const different = await getEbayUserAccessToken(config, tokenB);
    expect(different).toBe("access-token-2");
    expect(tokenRequests).toBe(2);
    expect(new URLSearchParams(calls[1]!.body!).get("refresh_token")).toBe(tokenB);
  });
});

describe("eBay Trading GetUser identity helper", () => {
  function makeTradingConfig(): EbayServerConfig {
    return {
      environment: "sandbox",
      clientId: "trading-client-id",
      clientSecret: "trading-client-secret",
      refreshToken: null,
      fulfillmentPolicyId: null,
      freeShippingFulfillmentPolicyId: null,
      paymentPolicyId: null,
      returnPolicyId: null,
      merchantLocationKey: null,
      marketplaceId: "EBAY_US",
      tradingCompatibilityLevel: "1323",
      researchConfigured: true,
      listingManagementConfigured: true,
      publishConfigured: false,
    };
  }

  const successXml = `<?xml version="1.0" encoding="utf-8"?>
<GetUserResponse xmlns="urn:ebay:apis:eBLBaseComponents">
  <Ack>Success</Ack>
  <User>
    <UserID>seller_user_1</UserID>
    <RegistrationAddress>
      <Name>Seller Name</Name>
      <Street1>123 Main St</Street1>
      <Street2>Suite 4</Street2>
      <CityName>San Jose</CityName>
      <StateOrProvince>CA</StateOrProvince>
      <PostalCode>95125</PostalCode>
      <Country>US</Country>
      <Phone>555-555-0100</Phone>
    </RegistrationAddress>
  </User>
</GetUserResponse>`;

  it("calls Trading GetUser with an explicit access token and extracts identity", async () => {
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
    const call = calls[0]!;
    expect(call.url).toBe("https://api.sandbox.ebay.com/ws/api.dll");
    expect(call.method).toBe("POST");
    expect(call.headers["x-ebay-api-call-name"]).toBe("GetUser");
    expect(call.headers["x-ebay-api-iaf-token"]).toBe("explicit-user-access-token");
    expect(call.body).toContain("<GetUserRequest");
    expect(JSON.stringify(identity)).not.toContain("GetUserResponse");
  });

  it("redacts tokens/secrets and fails safely when GetUser errors or omits UserID", async () => {
    stubFetch(() => ({
      status: 200,
      body: `<?xml version="1.0" encoding="utf-8"?>
<GetUserResponse xmlns="urn:ebay:apis:eBLBaseComponents">
  <Ack>Failure</Ack>
  <Errors>
    <ShortMessage>Invalid token explicit-user-access-token</ShortMessage>
    <LongMessage>Token explicit-user-access-token failed for trading-client-secret</LongMessage>
  </Errors>
</GetUserResponse>`,
    }));
    let caught: unknown;
    try {
      await getEbayUserIdentity(makeTradingConfig(), "explicit-user-access-token");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ProviderRequestError);
    const message = (caught as Error).message;
    expect(message).toContain("[redacted]");
    expect(message).not.toContain("explicit-user-access-token");
    expect(message).not.toContain("trading-client-secret");
    expect(message).not.toContain("<GetUserResponse");

    stubFetch(() => ({
      status: 200,
      body: `<?xml version="1.0" encoding="utf-8"?>
<GetUserResponse xmlns="urn:ebay:apis:eBLBaseComponents">
  <Ack>Success</Ack>
  <User><RegistrationAddress><CityName>San Jose</CityName></RegistrationAddress></User>
</GetUserResponse>`,
    }));
    await expect(
      getEbayUserIdentity(makeTradingConfig(), "some-token-value"),
    ).rejects.toMatchObject({ status: 502 });
    await expect(
      getEbayUserIdentity(makeTradingConfig(), "some-token-value"),
    ).rejects.toThrow("seller account ID");
  });
});
