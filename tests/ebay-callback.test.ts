import { describe, expect, it } from "vitest";
import {
  DEFAULT_EBAY_RETURN_TO,
  ebayOutcomeUrl,
  parseEbayCallbackParams,
  sanitizeEbayReturnTo,
} from "@/app/ebay/callback/callback-params";

describe("eBay OAuth callback params", () => {
  it("returns an authorization code when present", () => {
    expect(
      parseEbayCallbackParams({
        code: "  v^1.1#i^1#sandbox-code  ",
        state: "state-123",
      }),
    ).toEqual({
      kind: "code",
      code: "v^1.1#i^1#sandbox-code",
    });
  });

  it("handles repeated code query parameters", () => {
    expect(parseEbayCallbackParams({ code: ["first-code", "second-code"] })).toEqual({
      kind: "code",
      code: "first-code",
    });
  });

  it("parses URLSearchParams directly for route callbacks", () => {
    const params = new URLSearchParams("code=route-code&state=route-state&error=ignored");
    expect(parseEbayCallbackParams(params)).toEqual({
      kind: "code",
      code: "route-code",
    });
  });

  it("reports declined access and sanitized authorization errors", () => {
    expect(parseEbayCallbackParams({ error: "access_denied" })).toEqual({
      kind: "declined",
    });
    expect(parseEbayCallbackParams({ error: "invalid<scope> request" })).toEqual({
      kind: "error",
      error: "invalidscoperequest",
    });
  });

  it("reports a missing outcome when neither code nor error is supplied", () => {
    expect(parseEbayCallbackParams({})).toEqual({ kind: "missing" });
    expect(parseEbayCallbackParams({ code: "   " })).toEqual({ kind: "missing" });
  });
});

describe("eBay callback return path handling", () => {
  it("allows only the Settings and eBay return surfaces while preserving query/hash", () => {
    expect(sanitizeEbayReturnTo("/settings")).toBe("/settings");
    expect(sanitizeEbayReturnTo("/ebay?tab=active#listings")).toBe(
      "/ebay?tab=active#listings",
    );
    for (const candidate of [
      null,
      undefined,
      "",
      "/inventory",
      "https://attacker.example/settings",
      "//attacker.example/settings",
      "/\\attacker.example/settings",
      "/settings\n",
      `/${"a".repeat(600)}`,
    ]) {
      expect(sanitizeEbayReturnTo(candidate)).toBe(DEFAULT_EBAY_RETURN_TO);
    }
  });

  it("builds same-origin outcome URLs and replaces existing ebay status params", () => {
    const url = ebayOutcomeUrl(
      "https://app.flipkit.example",
      "/ebay?tab=active&ebay=stale#listings",
      "connected",
    );
    expect(url.toString()).toBe(
      "https://app.flipkit.example/ebay?tab=active&ebay=connected#listings",
    );
    expect(
      ebayOutcomeUrl(
        "https://app.flipkit.example",
        "https://attacker.example/ebay",
        "declined",
      ).toString(),
    ).toBe("https://app.flipkit.example/settings?ebay=declined");
  });
});
