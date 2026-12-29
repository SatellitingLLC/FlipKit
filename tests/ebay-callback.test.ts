import { describe, expect, it } from "vitest";
import {
  DEFAULT_EBAY_RETURN_TO,
  ebayOutcomeUrl,
  parseEbayCallbackParams,
  sanitizeEbayReturnTo,
} from "@/app/ebay/callback/callback-params";
describe("eBay OAuth callback params", () => {
  it("parses callback outcomes and sanitizes errors", () => {
    expect(parseEbayCallbackParams({ code: "  v^1.1#sandbox-code  " })).toEqual({
      kind: "code",
      code: "v^1.1#sandbox-code",
    });
    expect(
      parseEbayCallbackParams(new URLSearchParams("code=route-code&error=ignored")),
    ).toEqual({ kind: "code", code: "route-code" });
    expect(parseEbayCallbackParams({ error: "access_denied" })).toEqual({
      kind: "declined",
    });
    expect(parseEbayCallbackParams({ error: "invalid<scope> request" })).toEqual({
      kind: "error",
      error: "invalidscoperequest",
    });
    expect(parseEbayCallbackParams({ code: "   " })).toEqual({ kind: "missing" });
  });
  it("allowlists return paths and builds same-origin outcome URLs", () => {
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
    const url = (returnTo: string, outcome: string) =>
      ebayOutcomeUrl("https://app.flipkit.example", returnTo, outcome).toString();
    expect(url("/ebay?tab=active&ebay=stale#listings", "connected")).toBe(
      "https://app.flipkit.example/ebay?tab=active&ebay=connected#listings",
    );
    expect(url("https://attacker.example/ebay", "declined")).toBe(
      "https://app.flipkit.example/settings?ebay=declined",
    );
  });
});
