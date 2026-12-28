import { createHash, createSign, generateKeyPairSync } from "node:crypto";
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
import { GET, POST } from "@/app/api/ebay/account-deletion/route";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PUBLIC_KEY_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const { privateKey: otherPrivateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const ENDPOINT = "https://flip-kit-wheat.vercel.app/api/ebay/account-deletion";
const VERIFICATION_TOKEN = "flipkit-ebay-account-deletion-token-1234567890";
const ENV_KEYS = [
  "EBAY_API_ENV",
  "EBAY_PRODUCTION_CLIENT_ID",
  "EBAY_PRODUCTION_CLIENT_SECRET",
  "EBAY_SANDBOX_CLIENT_ID",
  "EBAY_SANDBOX_CLIENT_SECRET",
  "EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN",
  "EBAY_ACCOUNT_DELETION_ENDPOINT",
] as const;
const saved = new Map<string, string | undefined>();
let uniqueCounter = 0;

function unique(prefix: string): string {
  uniqueCounter += 1;
  return `${prefix}-${Date.now()}-${uniqueCounter}`;
}

beforeAll(() => {
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
});

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.EBAY_API_ENV = "production";
  process.env.EBAY_PRODUCTION_CLIENT_ID = unique("production-client");
  process.env.EBAY_PRODUCTION_CLIENT_SECRET = "production-client-secret";
  process.env.EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN = VERIFICATION_TOKEN;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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

type FetchCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
};

function stubEbayFetch(options?: {
  keyResponse?: unknown;
  keyStatus?: number;
  skipKeyBody?: boolean;
}) {
  const calls: FetchCall[] = [];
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
    calls.push({ url, method: init?.method ?? "GET", headers });

    if (url.includes("/identity/v1/oauth2/token")) {
      return new Response(
        JSON.stringify({ access_token: "test-app-token", expires_in: 7200 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/commerce/notification/v1/public_key/")) {
      if (options?.keyStatus && options.keyStatus !== 200) {
        return new Response("error", { status: options.keyStatus });
      }
      if (options?.skipKeyBody) {
        return new Response("not json", { status: 200 });
      }
      return new Response(
        JSON.stringify({ key: options?.keyResponse ?? PUBLIC_KEY_PEM }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`Unexpected fetch: ${init?.method ?? "GET"} ${url}`);
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}

function notificationPayload(topic = "MARKETPLACE_ACCOUNT_DELETION") {
  return {
    metadata: {
      topic,
      schemaVersion: "1.0",
      deprecated: false,
    },
    notification: {
      notificationId: "notification-1",
      eventDate: "2026-12-28T00:00:00.000Z",
      publishDate: "2026-12-28T00:00:00.010Z",
      publishAttemptCount: 1,
      data: {
        username: "buyer-secret-username",
        userId: "buyer-secret-user-id",
        eiasToken: "buyer-secret-eias-token",
      },
    },
  };
}

function signBody(body: string, kid: string, key = privateKey): string {
  const signature = createSign("ssl3-sha1").update(body).sign(key, "base64");
  return Buffer.from(JSON.stringify({ kid, signature }), "utf8").toString("base64");
}

function postRequest(body: string, signature?: string): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature !== undefined) headers["x-ebay-signature"] = signature;
  return new Request(ENDPOINT, { method: "POST", headers, body });
}

describe("GET /api/ebay/account-deletion challenge", () => {
  it("returns the SHA-256 challenge response for the configured endpoint", async () => {
    process.env.EBAY_ACCOUNT_DELETION_ENDPOINT = ENDPOINT;
    const response = await GET(new Request(`${ENDPOINT}?challenge_code=challenge-123`));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const expected = createHash("sha256")
      .update("challenge-123")
      .update(VERIFICATION_TOKEN)
      .update(ENDPOINT)
      .digest("hex");
    await expect(response.json()).resolves.toEqual({ challengeResponse: expected });
  });

  it("derives the endpoint from the request origin and path when no override is set", async () => {
    const response = await GET(
      new Request(`${ENDPOINT}?challenge_code=challenge-abc&ignored=1`),
    );
    expect(response.status).toBe(200);
    const expected = createHash("sha256")
      .update("challenge-abc")
      .update(VERIFICATION_TOKEN)
      .update(ENDPOINT)
      .digest("hex");
    await expect(response.json()).resolves.toEqual({ challengeResponse: expected });
  });

  it("rejects missing challenge codes and invalid configuration safely", async () => {
    let response = await GET(new Request(ENDPOINT));
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(JSON.stringify(await response.json())).not.toContain(VERIFICATION_TOKEN);

    delete process.env.EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN;
    response = await GET(new Request(`${ENDPOINT}?challenge_code=abc`));
    expect(response.status).toBe(503);
    const missingTokenBody = await response.json();
    expect(missingTokenBody).toMatchObject({
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        message: expect.stringContaining("EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN"),
      },
    });

    process.env.EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN = VERIFICATION_TOKEN;
    process.env.EBAY_ACCOUNT_DELETION_ENDPOINT =
      "http://flip-kit-wheat.vercel.app/callback";
    response = await GET(new Request(`${ENDPOINT}?challenge_code=abc`));
    expect(response.status).toBe(503);

    process.env.EBAY_ACCOUNT_DELETION_ENDPOINT = `${ENDPOINT}?extra=1`;
    response = await GET(new Request(`${ENDPOINT}?challenge_code=abc`));
    expect(response.status).toBe(503);

    process.env.EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN = "too-short";
    process.env.EBAY_ACCOUNT_DELETION_ENDPOINT = ENDPOINT;
    response = await GET(new Request(`${ENDPOINT}?challenge_code=abc`));
    expect(response.status).toBe(503);
  });
});

describe("POST /api/ebay/account-deletion notifications", () => {
  it("verifies the signature, acknowledges with 204, and logs no payload PII", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const kid = unique("kid");
    const { calls } = stubEbayFetch({
      keyResponse: PUBLIC_KEY_PEM.replace(/\r?\n/g, ""),
    });
    const body = JSON.stringify(notificationPayload());
    const response = await POST(postRequest(body, signBody(body, kid)));

    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(calls.map((call) => call.url)).toEqual([
      expect.stringContaining("/identity/v1/oauth2/token"),
      expect.stringContaining(
        `/commerce/notification/v1/public_key/${encodeURIComponent(kid)}`,
      ),
    ]);
    expect(calls[1]?.headers.authorization).toBe("Bearer test-app-token");

    const logged = info.mock.calls.map((entry) => String(entry[0])).join("\n");
    expect(logged).toContain('"event":"ebay.account_deletion"');
    expect(logged).toContain('"result":"acknowledged"');
    expect(logged).toContain('"recordsDeleted":0');
    expect(logged).not.toContain("buyer-secret-username");
    expect(logged).not.toContain("buyer-secret-user-id");
    expect(logged).not.toContain("buyer-secret-eias-token");
    expect(logged).not.toContain("notification-1");
  });

  it("accepts signatures over the raw request body formatting and caches public keys", async () => {
    const kid = unique("kid");
    const { calls } = stubEbayFetch();
    const body = JSON.stringify(notificationPayload(), null, 2);
    const signature = signBody(body, kid);
    expect((await POST(postRequest(body, signature))).status).toBe(204);
    const publicKeyCalls = () =>
      calls.filter((call) => call.url.includes("/commerce/notification/v1/public_key/"))
        .length;
    expect(publicKeyCalls()).toBe(1);

    const secondBody = JSON.stringify(notificationPayload());
    expect((await POST(postRequest(secondBody, signBody(secondBody, kid)))).status).toBe(
      204,
    );
    expect(publicKeyCalls()).toBe(1);
  });

  it("rejects missing, malformed, and invalid signatures with 412", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    let response = await POST(postRequest(JSON.stringify(notificationPayload())));
    expect(response.status).toBe(412);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    response = await POST(
      postRequest(JSON.stringify(notificationPayload()), "not-base64-json"),
    );
    expect(response.status).toBe(412);

    const kid = unique("kid");
    const { calls } = stubEbayFetch();
    const body = JSON.stringify(notificationPayload());
    response = await POST(postRequest(body, signBody(body, kid, otherPrivateKey)));
    expect(response.status).toBe(412);
    expect(calls.some((call) => call.url.includes("/public_key/"))).toBe(true);
    const logged = info.mock.calls.map((entry) => String(entry[0])).join("\n");
    expect(logged).toContain('"result":"invalid_signature"');
    expect(logged).not.toContain("buyer-secret");
  });

  it("handles public key lookup 404 as invalid signature and upstream failures as 502", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const body = JSON.stringify(notificationPayload());

    let kid = unique("kid");
    stubEbayFetch({ keyStatus: 404 });
    let response = await POST(postRequest(body, signBody(body, kid)));
    expect(response.status).toBe(412);

    kid = unique("kid");
    stubEbayFetch({ keyStatus: 500 });
    response = await POST(postRequest(body, signBody(body, kid)));
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      error: { code: "PROVIDER_REQUEST_FAILED" },
    });

    kid = unique("kid");
    stubEbayFetch({ skipKeyBody: true });
    response = await POST(postRequest(body, signBody(body, kid)));
    expect(response.status).toBe(502);
  });

  it("fails closed when eBay verification credentials are missing", async () => {
    delete process.env.EBAY_PRODUCTION_CLIENT_ID;
    delete process.env.EBAY_PRODUCTION_CLIENT_SECRET;
    const kid = unique("kid");
    const { fn } = stubEbayFetch();
    const body = JSON.stringify(notificationPayload());
    const response = await POST(postRequest(body, signBody(body, kid)));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        message: expect.stringContaining("EBAY_PRODUCTION_CLIENT_ID"),
      },
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it("validates JSON, payload schema, and body size after signature verification", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    let kid = unique("kid");
    stubEbayFetch();

    let response = await POST(postRequest("{not-json", "invalid"));
    expect(response.status).toBe(400);

    const invalidPayload = JSON.stringify({ metadata: {} });
    response = await POST(postRequest(invalidPayload, signBody(invalidPayload, kid)));
    expect(response.status).toBe(400);

    kid = unique("kid");
    const body = JSON.stringify(notificationPayload());
    response = await POST(postRequest(body, signBody(body, kid)));
    expect(response.status).toBe(204);

    const oversized = JSON.stringify({ padding: "x".repeat(300_000) });
    response = await POST(postRequest(oversized, signBody(oversized, kid)));
    expect(response.status).toBe(413);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("acknowledges valid signed notifications for other topics", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const kid = unique("kid");
    stubEbayFetch();
    const body = JSON.stringify(notificationPayload("OTHER_TOPIC"));
    const response = await POST(postRequest(body, signBody(body, kid)));
    expect(response.status).toBe(204);
    const logged = info.mock.calls.map((entry) => String(entry[0])).join("\n");
    expect(logged).toContain('"topic":"OTHER_TOPIC"');
  });
});
