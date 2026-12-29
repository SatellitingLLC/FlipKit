import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EBAY_BUSINESS_POLICIES_OPT_IN_URL,
  EBAY_BUSINESS_POLICIES_URL,
  EBAY_OAUTH_START_HREF,
  EbayConnectionRequestError,
  createEbayMerchantLocation,
  discoverEbayConnection,
  disconnectEbayConnection,
  getEbayConnection,
  isEbayConnectionSetupComplete,
  missingEbaySetupFields,
  needsEbayConnectionSetupDiscovery,
  updateEbayConnection,
} from "@/features/ebay/connection-client";
import { ebayCallbackNotice } from "@/features/ebay/components/ebay-callback-notice";
import {
  EbayConnectPrompt,
  EbayConnectionCard,
  EbayConnectionIdentity,
} from "@/features/ebay/components/ebay-connection-card";
import { buildEbaySetupPatch } from "@/features/ebay/components/ebay-connection-setup";
import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionSummary,
} from "@/features/ebay/connection-types";

const root = path.resolve(import.meta.dirname, "..");

function source(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function section(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  if (from === -1 || to === -1) throw new Error(`Missing section ${start} -> ${end}`);
  return text.slice(from, to);
}

type MockCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
  cache?: RequestCache;
};

function stubJsonFetch(handler: (call: MockCall) => { status?: number; body: unknown }) {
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
    const call: MockCall = {
      url,
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? init.body : null,
      cache: init?.cache,
    };
    calls.push(call);
    const mocked = handler(call);
    return new Response(JSON.stringify(mocked.body), {
      status: mocked.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const connectedSummary: EbayConnectionSummary = {
  environment: "sandbox",
  status: "connected",
  ebayUserId: "ebay-user-1",
  ebayUsername: "northside-finds",
  scopes: ["sell.inventory.readwrite"],
  fulfillmentPolicyId: "fulfillment-1",
  freeShippingFulfillmentPolicyId: "fulfillment-free",
  paymentPolicyId: "payment-1",
  returnPolicyId: "return-1",
  merchantLocationKey: "warehouse-1",
  merchantLocationName: "FlipKit Warehouse",
  refreshTokenExpiresAt: null,
  connectedAt: "2026-12-20T12:00:00.000Z",
  disconnectedAt: null,
  createdAt: "2026-12-20T12:00:00.000Z",
  updatedAt: "2026-12-20T12:00:00.000Z",
};

const discoveryResult: EbayConnectionDiscoveryResult = {
  summary: connectedSummary,
  environment: "sandbox",
  status: "connected",
  fulfillmentPolicies: [
    {
      id: "fulfillment-1",
      name: "Standard shipping",
      type: "fulfillment",
      description: null,
      freeShipping: false,
    },
    {
      id: "fulfillment-free",
      name: "Free shipping",
      type: "fulfillment",
      description: null,
      freeShipping: true,
    },
  ],
  paymentPolicies: [
    {
      id: "payment-1",
      name: "Managed payments",
      type: "payment",
      description: null,
      freeShipping: false,
    },
  ],
  returnPolicies: [
    {
      id: "return-1",
      name: "30 day returns",
      type: "return",
      description: null,
      freeShipping: false,
    },
  ],
  locations: [
    {
      key: "warehouse-1",
      name: "FlipKit Warehouse",
      status: "ENABLED",
      locationTypes: ["WAREHOUSE"],
    },
  ],
  missingFields: [],
  optInPending: false,
  optInActive: true,
  eligibilityMessage: null,
  setupMessage: null,
};

const infoPayload = {
  environment: "sandbox" as const,
  appConfigured: true,
  appIssue: null,
  missingEnvVars: [],
  connection: connectedSummary,
  legacy: false,
  setupComplete: true,
};

describe("eBay connection client", () => {
  it("calls the documented connection endpoints with the right methods and payloads", async () => {
    const { calls } = stubJsonFetch((call) => {
      if (call.url === "/api/ebay/connection" && call.method === "GET") {
        return { body: infoPayload };
      }
      if (call.url === "/api/ebay/connection/discover") {
        return { body: discoveryResult };
      }
      if (call.url === "/api/ebay/connection" && call.method === "PATCH") {
        return {
          body: { connection: connectedSummary, setupComplete: true },
        };
      }
      if (call.url === "/api/ebay/connection/location") {
        return { body: discoveryResult };
      }
      if (call.url === "/api/ebay/connection" && call.method === "DELETE") {
        return {
          body: {
            disconnected: true,
            connection: { ...connectedSummary, status: "disconnected" },
          },
        };
      }
      throw new Error(`Unexpected request ${call.method} ${call.url}`);
    });

    await expect(getEbayConnection()).resolves.toEqual(infoPayload);
    expect(calls[0]).toMatchObject({
      url: "/api/ebay/connection",
      method: "GET",
      body: null,
      cache: "no-store",
    });
    expect(calls[0]?.headers["content-type"]).toBeUndefined();

    await expect(discoverEbayConnection()).resolves.toEqual(discoveryResult);
    expect(calls[1]).toMatchObject({
      url: "/api/ebay/connection/discover",
      method: "POST",
      body: "{}",
      cache: "no-store",
    });
    expect(calls[1]?.headers["content-type"]).toBe("application/json");

    const patch = {
      paymentPolicyId: "payment-2",
      freeShippingFulfillmentPolicyId: null,
      merchantLocationKey: "warehouse-1",
      merchantLocationName: "FlipKit Warehouse",
    };
    await expect(updateEbayConnection(patch)).resolves.toEqual({
      connection: connectedSummary,
      setupComplete: true,
    });
    expect(calls[2]).toMatchObject({
      url: "/api/ebay/connection",
      method: "PATCH",
      cache: "no-store",
    });
    expect(calls[2]?.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[2]!.body!)).toEqual(patch);

    const location = {
      name: "FlipKit Warehouse",
      phone: "555-0100",
      addressLine1: "1 Main St",
      city: "Austin",
      stateOrProvince: "TX",
      postalCode: "78701",
      country: "US",
    };
    await expect(createEbayMerchantLocation(location)).resolves.toEqual(discoveryResult);
    expect(calls[3]).toMatchObject({
      url: "/api/ebay/connection/location",
      method: "POST",
      cache: "no-store",
    });
    expect(JSON.parse(calls[3]!.body!)).toEqual(location);

    await expect(disconnectEbayConnection()).resolves.toMatchObject({
      disconnected: true,
    });
    expect(calls[4]).toMatchObject({
      url: "/api/ebay/connection",
      method: "DELETE",
      body: null,
      cache: "no-store",
    });
  });

  it("extracts safe API error messages and codes from non-OK responses", async () => {
    stubJsonFetch(() => ({
      status: 409,
      body: {
        error: {
          code: "EBAY_NOT_CONNECTED",
          message: "Connect an eBay seller account to continue.",
        },
      },
    }));
    const caught = await getEbayConnection().catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(EbayConnectionRequestError);
    expect(caught).toMatchObject({
      status: 409,
      code: "EBAY_NOT_CONNECTED",
      message: "Connect an eBay seller account to continue.",
    });
  });

  it("uses a safe session-expired message on 401 and falls back for unreadable errors", async () => {
    stubJsonFetch(() => ({
      status: 401,
      body: { error: { code: "UNAUTHORIZED", message: "raw upstream detail" } },
    }));
    await expect(getEbayConnection()).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
      message: "Your session has expired. Sign in again to continue.",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("not json", { status: 500 })),
    );
    await expect(getEbayConnection()).rejects.toMatchObject({
      status: 500,
      code: null,
      message: "Request failed (500).",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    await expect(getEbayConnection()).rejects.toMatchObject({
      status: 0,
      code: null,
      message:
        "FlipKit's server could not be reached. Check your connection and try again.",
    });
  });

  it("derives setup completeness and missing fields consistently", () => {
    expect(isEbayConnectionSetupComplete(null)).toBe(false);
    expect(isEbayConnectionSetupComplete(connectedSummary)).toBe(true);
    expect(
      isEbayConnectionSetupComplete({ ...connectedSummary, returnPolicyId: null }),
    ).toBe(false);
    expect(
      isEbayConnectionSetupComplete({
        ...connectedSummary,
        status: "pending_opt_in",
      }),
    ).toBe(false);
    expect(
      isEbayConnectionSetupComplete({
        ...connectedSummary,
        status: "needs_setup",
      }),
    ).toBe(false);

    expect(missingEbaySetupFields(null)).toEqual([
      "fulfillmentPolicyId",
      "paymentPolicyId",
      "returnPolicyId",
      "merchantLocationKey",
    ]);
    expect(
      missingEbaySetupFields({
        ...connectedSummary,
        fulfillmentPolicyId: null,
        merchantLocationKey: "  ",
      }),
    ).toEqual(["fulfillmentPolicyId", "merchantLocationKey"]);
    expect(missingEbaySetupFields(connectedSummary)).toEqual([]);

    expect(needsEbayConnectionSetupDiscovery(null)).toBe(false);
    expect(
      needsEbayConnectionSetupDiscovery({
        ...connectedSummary,
        status: "disconnected",
      }),
    ).toBe(false);
    expect(
      needsEbayConnectionSetupDiscovery({
        ...connectedSummary,
        status: "reconnect_required",
      }),
    ).toBe(false);
    expect(needsEbayConnectionSetupDiscovery(connectedSummary)).toBe(false);
    expect(
      needsEbayConnectionSetupDiscovery({
        ...connectedSummary,
        status: "pending_opt_in",
      }),
    ).toBe(true);
    expect(
      needsEbayConnectionSetupDiscovery({
        ...connectedSummary,
        status: "connected",
        paymentPolicyId: null,
      }),
    ).toBe(true);
  });

  it("exposes the documented external URLs and OAuth start path", () => {
    expect(EBAY_OAUTH_START_HREF).toBe("/api/ebay/oauth/start?next=/settings");
    expect(EBAY_BUSINESS_POLICIES_URL).toBe("https://www.ebay.com/bp/manage");
    expect(EBAY_BUSINESS_POLICIES_OPT_IN_URL).toBe("https://www.ebay.com/bp/policyoptin");
  });
});

describe("eBay OAuth callback notices", () => {
  it("maps every callback outcome to simple user-facing copy", () => {
    expect(ebayCallbackNotice("connected")).toMatchObject({
      tone: "success",
      title: "eBay connected",
    });
    expect(ebayCallbackNotice("setup")).toMatchObject({
      tone: "info",
      title: "eBay connected — finish setup below",
    });
    expect(ebayCallbackNotice("declined")).toMatchObject({
      tone: "danger",
      title: "eBay authorization was declined",
    });
    expect(ebayCallbackNotice("invalid_state")).toMatchObject({
      tone: "danger",
      title: "eBay link expired; try again",
    });
    expect(ebayCallbackNotice("session_expired")).toMatchObject({
      tone: "danger",
      title: "Your session expired",
    });
    expect(ebayCallbackNotice("config_missing")).toMatchObject({
      tone: "warning",
      title: "eBay app setup is incomplete",
    });
    expect(ebayCallbackNotice("already_linked").tone).toBe("danger");
    expect(ebayCallbackNotice("missing_code").tone).toBe("danger");
    expect(ebayCallbackNotice("error").tone).toBe("danger");
    expect(ebayCallbackNotice("something_else")).toMatchObject({
      tone: "danger",
      title: "eBay connection failed",
    });
  });

  it("reads ?ebay= after mount and clears it without useSearchParams", () => {
    const callbackSource = source(
      "src/features/ebay/components/ebay-callback-notice.tsx",
    );
    expect(callbackSource).toContain("new URLSearchParams(window.location.search)");
    expect(callbackSource).toContain('get("ebay")');
    expect(callbackSource).toContain("window.history.replaceState");
    expect(callbackSource).not.toContain("useSearchParams");
  });
});

describe("eBay connection card markup and contracts", () => {
  const cardSource = source("src/features/ebay/components/ebay-connection-card.tsx");
  const setupSource = source("src/features/ebay/components/ebay-connection-setup.tsx");
  const clientSource = source("src/features/ebay/connection-client.ts");

  it("renders an accessible loading skeleton while the connection loads", () => {
    const html = renderToStaticMarkup(React.createElement(EbayConnectionCard));
    expect(html).toContain('data-testid="ebay-connection-card"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading eBay connection");
    expect(html).toContain('role="status"');
    expect(html).not.toContain("Connect eBay");
  });

  it("renders the Connect eBay prompt with a top-level OAuth link", () => {
    const html = renderToStaticMarkup(
      React.createElement(EbayConnectPrompt, {
        legacy: false,
        lastConnection: null,
      }),
    );
    expect(html).toContain('data-testid="ebay-connect"');
    expect(html).toContain("Connect eBay");
    expect(html).toContain(
      "Sign in to eBay and approve access. FlipKit will find your policies and warehouse location automatically.",
    );
    expect(html).toContain('href="/api/ebay/oauth/start?next=/settings"');
    expect(html).toContain("<a ");
    expect(html).not.toContain("Connected via server environment (legacy)");
  });

  it("renders the legacy server-environment banner and own-account link", () => {
    const html = renderToStaticMarkup(
      React.createElement(EbayConnectPrompt, {
        legacy: true,
        lastConnection: null,
      }),
    );
    expect(html).toContain('data-testid="ebay-legacy"');
    expect(html).toContain("Connected via server environment (legacy)");
    expect(html).toContain("Connect your own eBay account");
    expect(html).toContain('href="/api/ebay/oauth/start?next=/settings"');
    expect(html).not.toContain(">Connect eBay<");
  });

  it("shows last disconnected account and date briefly", () => {
    const html = renderToStaticMarkup(
      React.createElement(EbayConnectPrompt, {
        legacy: false,
        lastConnection: {
          ...connectedSummary,
          status: "disconnected",
          disconnectedAt: "2026-12-22T12:00:00.000Z",
        },
      }),
    );
    expect(html).toContain("Last eBay account: northside-finds");
    expect(html).toContain("Disconnected");
    expect(html).toContain("Dec 22, 2026");
  });

  it("renders connected identity, environment badge, and connected date", () => {
    const productionHtml = renderToStaticMarkup(
      React.createElement(EbayConnectionIdentity, {
        connection: { ...connectedSummary, environment: "production" },
      }),
    );
    expect(productionHtml).toContain("Connected as northside-finds");
    expect(productionHtml).toContain("Production");
    expect(productionHtml).toContain("Connected Dec 20, 2026");

    const sandboxHtml = renderToStaticMarkup(
      React.createElement(EbayConnectionIdentity, {
        connection: connectedSummary,
      }),
    );
    expect(sandboxHtml).toContain("Sandbox");
    expect(sandboxHtml).not.toContain("Production");
  });

  it("handles missing app configuration with env var names and no Connect button", () => {
    const missingBranch = section(
      cardSource,
      "} else if (info && !info.appConfigured) {",
      '} else if (!connection || connection.status === "disconnected") {',
    );
    expect(missingBranch).toContain("eBay app setup is incomplete on this deployment");
    expect(missingBranch).toContain("EbayEnvVarList");
    expect(missingBranch).toContain("info.missingEnvVars");
    expect(missingBranch).toContain("info.appIssue");
    expect(cardSource).toContain("envVars.map");
    expect(missingBranch).not.toContain("EBAY_OAUTH_START_HREF");
    expect(missingBranch).not.toContain("Connect eBay");
    expect(clientSource).not.toContain("EbayConnectPrompt");
  });

  it("auto-discovers incomplete connections once on mount and supports re-check", () => {
    const mountEffect = section(cardSource, "useEffect(() => {", "}, [reloadKey]);");
    expect(mountEffect).toContain("getEbayConnection()");
    expect(mountEffect).toContain("needsEbayConnectionSetupDiscovery");
    expect(mountEffect).toContain("discoverEbayConnection()");
    expect(cardSource).toContain("async function handleDiscover()");
    expect(cardSource).toContain("discoverEbayConnection()");
    expect(setupSource).toContain("Re-check eBay");
    expect(setupSource.replace(/\s+/g, " ")).toContain("up to 24 hours");
    expect(setupSource).toContain("optInPending");
    expect(setupSource).toContain("discovery?.eligibilityMessage");
    expect(setupSource).toContain("discovery?.setupMessage");
    expect(cardSource).toContain("isReconnectRequiredRequestError");
    expect(cardSource).toContain('status: "reconnect_required" as const');
  });

  it("renders reconnect and setup states with accessible controls", () => {
    expect(cardSource).toContain('connection.status === "reconnect_required"');
    expect(cardSource).toContain("Reconnect eBay");
    expect(setupSource).toContain('label="Payment policy"');
    expect(setupSource).toContain('label="Return policy"');
    expect(setupSource).toContain('label="Shipping policy (buyer-pays)"');
    expect(setupSource).toContain('label="Free-shipping policy (optional)"');
    expect(setupSource).toContain('label="Merchant location"');
    expect(setupSource).toContain("(Free shipping)");
    expect(setupSource).toContain("Save setup");
    expect(setupSource).toContain("Create payment, shipping, and return policies in");
    expect(setupSource).toContain("eBay Seller Hub → Business policies");
    expect(setupSource).toContain("EBAY_BUSINESS_POLICIES_URL");
    expect(setupSource).toContain("EBAY_BUSINESS_POLICIES_OPT_IN_URL");
    expect(setupSource).toContain('target="_blank"');
    expect(setupSource).toContain('rel="noopener noreferrer"');
    expect(setupSource).toContain("policyOptionLabel");
    expect(setupSource).toContain("setupForm.paymentPolicyId");
    expect(setupSource).toContain("setupForm.returnPolicyId");
    expect(setupSource).toContain("setupForm.fulfillmentPolicyId");
    expect(setupSource).toContain("setupForm.freeShippingFulfillmentPolicyId");
    expect(setupSource).toContain("setupForm.merchantLocationKey");
  });

  it("renders the compact warehouse location form with required fields and US default", () => {
    expect(setupSource).toContain('label="Location name (optional)"');
    expect(setupSource).toContain('label="Phone"');
    expect(setupSource).toContain('label="Address line 1"');
    expect(setupSource).toContain('label="City"');
    expect(setupSource).toContain('label="State or province"');
    expect(setupSource).toContain('label="Postal code"');
    expect(setupSource).toContain('label="Country"');
    expect(setupSource).toContain('country: "US"');
    expect(cardSource).toContain("createEbayMerchantLocation(");
    expect(setupSource).toContain("Save warehouse location");
    expect(setupSource).toContain("locationError");
    expect(setupSource).toContain("showLocationForm");
  });

  it("saves setup via PATCH and confirms disconnect through an alert dialog", () => {
    expect(cardSource).toContain("updateEbayConnection(patch)");
    expect(cardSource).toContain("buildEbaySetupPatch");
    expect(cardSource).toContain("disconnectEbayConnection()");
    expect(cardSource).toContain("AlertDialog");
    expect(cardSource).toContain("Disconnect eBay account?");
    expect(cardSource).toContain("Disconnect eBay");
    expect(cardSource).toContain("ebay-disconnect-confirm");
    expect(cardSource).toContain("isEbayConnectionSetupComplete(connection)");
    expect(cardSource).toContain("Setup complete");
    expect(cardSource).not.toMatch(
      /service_role|refresh_token|client_secret|access_token/i,
    );
  });

  it("builds PATCH payloads from available discovery options only", () => {
    const form = {
      fulfillmentPolicyId: "fulfillment-free",
      freeShippingFulfillmentPolicyId: "fulfillment-free",
      paymentPolicyId: "payment-1",
      returnPolicyId: "return-1",
      merchantLocationKey: "warehouse-1",
    };
    expect(buildEbaySetupPatch(form, discoveryResult, connectedSummary)).toEqual({
      fulfillmentPolicyId: "fulfillment-free",
      freeShippingFulfillmentPolicyId: "fulfillment-free",
      paymentPolicyId: "payment-1",
      returnPolicyId: "return-1",
      merchantLocationKey: "warehouse-1",
      merchantLocationName: "FlipKit Warehouse",
    });

    expect(
      buildEbaySetupPatch(
        { ...form, fulfillmentPolicyId: "", freeShippingFulfillmentPolicyId: "" },
        discoveryResult,
        connectedSummary,
      ),
    ).toMatchObject({
      fulfillmentPolicyId: null,
      freeShippingFulfillmentPolicyId: null,
    });

    const emptyDiscovery: EbayConnectionDiscoveryResult = {
      ...discoveryResult,
      fulfillmentPolicies: [],
      paymentPolicies: [],
      returnPolicies: [],
      locations: [],
    };
    expect(
      buildEbaySetupPatch(form, emptyDiscovery, {
        ...connectedSummary,
        freeShippingFulfillmentPolicyId: null,
      }),
    ).toEqual({});
    expect(buildEbaySetupPatch(form, null, connectedSummary)).toEqual({});
  });
});
