import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EbayConnectionRequestError,
  createEbayMerchantLocation,
  discoverEbayConnection,
  disconnectEbayConnection,
  getEbayConnection,
  isEbayConnectionSetupComplete,
  missingEbaySetupFields,
  updateEbayConnection,
} from "@/features/ebay/connection-client";
import {
  EbayConnectionCard,
  buildEbaySetupPatch,
  ebayCallbackNotice,
} from "@/features/ebay/components/ebay-connection-card";
import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionSummary,
} from "@/features/ebay/connection-types";

const cardSource = fs.readFileSync(
  path.resolve(
    import.meta.dirname,
    "../src/features/ebay/components/ebay-connection-card.tsx",
  ),
  "utf8",
);

type Call = {
  url: string;
  method: string;
  body: string | null;
  contentType: string | null;
  cache?: RequestCache;
};

function stubFetch(respond: (call: Call) => { status?: number; body?: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = {
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : null,
        contentType: new Headers(init?.headers).get("content-type"),
        cache: init?.cache,
      };
      calls.push(call);
      const mocked = respond(call);
      const body =
        typeof mocked.body === "string" ? mocked.body : JSON.stringify(mocked.body);
      return new Response(body, { status: mocked.status ?? 200 });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const connectedSummary: EbayConnectionSummary = {
  environment: "sandbox",
  status: "connected",
  ebayUserId: "ebay-user-1",
  ebayUsername: "northside-finds",
  fulfillmentPolicyId: "fulfillment-1",
  freeShippingFulfillmentPolicyId: "fulfillment-free",
  paymentPolicyId: "payment-1",
  returnPolicyId: "return-1",
  merchantLocationKey: "warehouse-1",
  merchantLocationName: "FlipKit Warehouse",
  connectedAt: "2026-12-20T12:00:00.000Z",
  updatedAt: "2026-12-20T12:00:00.000Z",
};

const discoveryResult: EbayConnectionDiscoveryResult = {
  connection: connectedSummary,
  fulfillmentPolicies: [
    { id: "fulfillment-1", name: "Standard shipping" },
    { id: "fulfillment-free", name: "Free shipping", freeShipping: true },
  ],
  paymentPolicies: [{ id: "payment-1", name: "Managed payments" }],
  returnPolicies: [{ id: "return-1", name: "30 day returns" }],
  locations: [{ key: "warehouse-1", name: "FlipKit Warehouse" }],
  missingFields: [],
  message: null,
};

describe("eBay connection client", () => {
  it("calls each connection endpoint with the expected method and body", async () => {
    const calls = stubFetch(({ url, method }) => {
      if (url.endsWith("/discover") || url.endsWith("/location"))
        return { body: discoveryResult };
      if (method === "GET")
        return { body: { appConfigured: true, connection: connectedSummary } };
      if (method === "PATCH")
        return { body: { connection: connectedSummary, setupComplete: true } };
      if (method === "DELETE") return { body: { disconnected: true } };
      throw new Error(`Unexpected ${method} ${url}`);
    });
    const patch = { paymentPolicyId: "payment-2", merchantLocationKey: "warehouse-1" };
    const location = {
      phone: "555-0100",
      addressLine1: "1 Main St",
      city: "Austin",
      stateOrProvince: "TX",
      postalCode: "78701",
      country: "US",
    };
    await expect(getEbayConnection()).resolves.toMatchObject({
      connection: connectedSummary,
    });
    await discoverEbayConnection();
    await updateEbayConnection(patch);
    await createEbayMerchantLocation(location);
    await expect(disconnectEbayConnection()).resolves.toEqual({ disconnected: true });
    expect(calls.map((call) => [call.url, call.method, call.body, call.cache])).toEqual([
      ["/api/ebay/connection", "GET", null, "no-store"],
      ["/api/ebay/connection/discover", "POST", "{}", "no-store"],
      ["/api/ebay/connection", "PATCH", JSON.stringify(patch), "no-store"],
      ["/api/ebay/connection/location", "POST", JSON.stringify(location), "no-store"],
      ["/api/ebay/connection", "DELETE", null, "no-store"],
    ]);
    expect(calls.filter((c) => c.contentType)).toHaveLength(3);
  });

  it("maps API, session, malformed, and network failures to safe errors", async () => {
    stubFetch(() => ({
      status: 409,
      body: {
        error: {
          code: "EBAY_NOT_CONNECTED",
          message: "Connect an eBay seller account to continue.",
        },
      },
    }));
    const conflict = await getEbayConnection().catch((error: unknown) => error);
    expect(conflict).toBeInstanceOf(EbayConnectionRequestError);
    expect(conflict).toMatchObject({ status: 409, code: "EBAY_NOT_CONNECTED" });
    expect((conflict as Error).message).toBe(
      "Connect an eBay seller account to continue.",
    );
    stubFetch(() => ({ status: 401, body: { error: { message: "raw upstream" } } }));
    const unauthorized = await getEbayConnection().catch((error: unknown) => error);
    expect(unauthorized).toMatchObject({ status: 401, code: "UNAUTHORIZED" });
    expect((unauthorized as Error).message).toBe(
      "Your session has expired. Sign in again to continue.",
    );
    stubFetch(() => ({ status: 500, body: "not json" }));
    await expect(getEbayConnection()).rejects.toThrow("Request failed (500).");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error())),
    );
    await expect(getEbayConnection()).rejects.toThrow(/could not be reached/);
  });

  it("checks setup completeness and missing required fields", () => {
    const partial = { ...connectedSummary, returnPolicyId: null };
    expect(isEbayConnectionSetupComplete(null)).toBe(false);
    expect(isEbayConnectionSetupComplete(connectedSummary)).toBe(true);
    expect(isEbayConnectionSetupComplete(partial)).toBe(false);
    expect(missingEbaySetupFields(null).join(",")).toBe(
      "fulfillmentPolicyId,paymentPolicyId,returnPolicyId,merchantLocationKey",
    );
    const missing = missingEbaySetupFields({
      ...connectedSummary,
      fulfillmentPolicyId: null,
      merchantLocationKey: "  ",
    });
    expect(missing).toEqual(["fulfillmentPolicyId", "merchantLocationKey"]);
  });
});

describe("eBay callback notices", () => {
  it("maps key outcomes and clears the one-time param", () => {
    expect(
      ["connected", "setup", "declined", "config_missing", "other"].map((code) => {
        const notice = ebayCallbackNotice(code);
        return [notice.tone, notice.title];
      }),
    ).toEqual([
      ["success", "eBay connected"],
      ["info", "eBay connected — finish setup below"],
      ["danger", "eBay authorization was declined"],
      ["warning", "eBay app setup is incomplete"],
      ["danger", "eBay connection failed"],
    ]);
    expect(cardSource).toContain("new URLSearchParams(window.location.search)");
    expect(cardSource).toContain("window.history.replaceState");
  });
});

describe("eBay connection card", () => {
  it("renders an accessible loading state", () => {
    const html = renderToStaticMarkup(React.createElement(EbayConnectionCard));
    expect(html).toContain('data-testid="ebay-connection-card"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading eBay connection");
    expect(html).not.toContain("Connect eBay");
  });

  it("keeps simplified connect, reconnect, config, setup, and disconnect states", () => {
    const text = cardSource.replace(/\s+/g, " ");
    expect(text).toMatch(
      /Payment policy|Return policy|Shipping policy \(buyer-pays\)|Free-shipping policy \(optional\)|Merchant location|Location name \(optional\)|Address line 1|State or province|Postal code|Country/,
    );
    expect(text).toMatch(
      /Connect eBay|Reconnect eBay|info\.appConfigured|info\.missingEnvVars|eBay app setup is incomplete on this deployment/,
    );
    expect(text).toMatch(
      /Save setup|Re-check eBay|Save warehouse location|Disconnect eBay account\?|Disconnect eBay|AlertDialog|EBAY_BUSINESS_POLICIES_URL|target="_blank"|rel="noopener noreferrer"|updateEbayConnection\(patch\)|createEbayMerchantLocation\(|disconnectEbayConnection\(\)/,
    );
    expect(cardSource).not.toMatch(
      /legacy|pending_opt_in|optInPending|appIssue|disconnectedAt|scopes|refreshTokenExpiresAt|service_role|refresh_token|client_secret|access_token/i,
    );
  });

  it("builds setup PATCH payloads from discovered options only", () => {
    const form = {
      fulfillmentPolicyId: "fulfillment-free",
      freeShippingFulfillmentPolicyId: "fulfillment-free",
      paymentPolicyId: "payment-1",
      returnPolicyId: "return-1",
      merchantLocationKey: "warehouse-1",
    };
    expect(buildEbaySetupPatch(form, discoveryResult)).toEqual({
      fulfillmentPolicyId: "fulfillment-free",
      freeShippingFulfillmentPolicyId: "fulfillment-free",
      paymentPolicyId: "payment-1",
      returnPolicyId: "return-1",
      merchantLocationKey: "warehouse-1",
    });
    expect(
      buildEbaySetupPatch(
        { ...form, fulfillmentPolicyId: "", freeShippingFulfillmentPolicyId: "" },
        discoveryResult,
      ),
    ).toMatchObject({ fulfillmentPolicyId: null, freeShippingFulfillmentPolicyId: null });
    const emptyDiscovery: EbayConnectionDiscoveryResult = {
      ...discoveryResult,
      connection: { ...connectedSummary, freeShippingFulfillmentPolicyId: null },
      fulfillmentPolicies: [],
      paymentPolicies: [],
      returnPolicies: [],
      locations: [],
    };
    expect(buildEbaySetupPatch(form, emptyDiscovery)).toEqual({});
    expect(buildEbaySetupPatch(form, null)).toEqual({});
  });
});
