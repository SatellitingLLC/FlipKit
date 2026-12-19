import { describe, expect, it } from "vitest";
import { resolveLoginNextPath } from "@/app/login/login-redirect";

const ORIGIN = "https://app.flipkit.example";

describe("login next target", () => {
  it("preserves path, query, and hash for safe root-relative targets", () => {
    expect(resolveLoginNextPath("/ebay?tab=active#top", ORIGIN)).toBe(
      "/ebay?tab=active#top",
    );
    expect(resolveLoginNextPath("/", ORIGIN)).toBe("/");
  });

  it("falls back to / for backslash-normalized and protocol-relative targets", () => {
    const hostile = [
      "/\\attacker.example/path",
      "//attacker.example/path",
      "\\attacker.example/path",
      "/..//attacker.example/path",
      " /\\attacker.example/path",
    ];
    for (const candidate of hostile) {
      expect(resolveLoginNextPath(candidate, ORIGIN)).toBe("/");
    }
  });

  it("falls back to / for absolute, non-root-relative, and control-character targets", () => {
    const hostile = [
      "https://attacker.example",
      "https://attacker.example/path",
      "https://app.flipkit.example/ebay",
      "javascript:alert(1)",
      "ebay",
      "/inventory\r\nLocation: https://attacker.example",
      "\t/ebay",
      "/\u0000ebay",
      "/\u007febay",
    ];
    for (const candidate of hostile) {
      expect(resolveLoginNextPath(candidate, ORIGIN)).toBe("/");
    }
  });

  it("falls back to / for null and empty values", () => {
    expect(resolveLoginNextPath(null, ORIGIN)).toBe("/");
    expect(resolveLoginNextPath("", ORIGIN)).toBe("/");
    expect(resolveLoginNextPath("   ", ORIGIN)).toBe("/");
  });
});
