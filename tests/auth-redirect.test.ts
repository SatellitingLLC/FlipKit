import { describe, expect, it } from "vitest";
import { resolveSafeNextUrl, safeNextPath } from "@/lib/auth/redirect";

const ORIGIN = "https://app.flipkit.example";

describe("post-auth redirect sanitization", () => {
  it("keeps safe same-origin paths with query and hash", () => {
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath("")).toBe("/");
    expect(safeNextPath("/inventory?filter=draft#top")).toBe(
      "/inventory?filter=draft#top",
    );
    const resolved = resolveSafeNextUrl("/ebay?tab=active", ORIGIN);
    expect(resolved.href).toBe(`${ORIGIN}/ebay?tab=active`);
  });

  it("rejects off-site, protocol-relative, and backslash-normalized targets", () => {
    const hostile = [
      "https://attacker.example/path",
      "http://attacker.example",
      "//attacker.example/path",
      "/\\attacker.example/path",
      "\\attacker.example/path",
      "javascript:alert(1)",
      "/%5cattacker.example/path",
      "/ok\r\nLocation: https://attacker.example",
    ];
    for (const candidate of hostile) {
      const resolved = resolveSafeNextUrl(candidate, ORIGIN);
      expect(resolved.origin).toBe(ORIGIN);
      if (candidate === "/%5cattacker.example/path") {
        // Percent-encoded backslashes remain an ordinary same-origin path.
        expect(resolved.pathname).toBe("/%5cattacker.example/path");
      } else {
        expect(resolved.href).toBe(`${ORIGIN}/`);
      }
    }
    expect(safeNextPath("/\\attacker.example/path")).toBe("/");
  });
});
