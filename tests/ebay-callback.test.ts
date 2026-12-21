import { describe, expect, it } from "vitest";
import { parseEbayCallbackParams } from "@/app/ebay/callback/callback-params";

describe("eBay sandbox callback params", () => {
  it("returns an authorization code and state when present", () => {
    expect(
      parseEbayCallbackParams({
        code: "  v^1.1#i^1#sandbox-code  ",
        state: "  state-123  ",
      }),
    ).toEqual({
      kind: "code",
      code: "v^1.1#i^1#sandbox-code",
      state: "state-123",
    });
  });

  it("handles repeated query parameters and missing state", () => {
    expect(parseEbayCallbackParams({ code: ["first-code", "second-code"] })).toEqual({
      kind: "code",
      code: "first-code",
      state: null,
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
