import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/config/server", () => ({
  getAppMode: () => "connected",
  getSupabaseConfig: () => ({
    url: "https://project.supabase.co",
    anonKey: "anon-key",
  }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "user-1" } } }),
    },
  }),
}));

import { proxy } from "@/proxy";

const ORIGIN = "https://app.flipkit.example";

describe("proxy authenticated login redirect", () => {
  it("preserves query strings and hashes from the next target", async () => {
    const request = new NextRequest(
      `${ORIGIN}/login?next=${encodeURIComponent("/ebay?tab=active#listings")}`,
    );
    const response = await proxy(request);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/ebay?tab=active#listings`);
  });

  it("falls back to the app root for off-site, protocol-relative, and backslash targets", async () => {
    const hostile = [
      "https://attacker.example/path",
      "//attacker.example/path",
      "/\\attacker.example/path",
      "javascript:alert(1)",
    ];
    for (const candidate of hostile) {
      const request = new NextRequest(
        `${ORIGIN}/login?next=${encodeURIComponent(candidate)}`,
      );
      const response = await proxy(request);
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(`${ORIGIN}/`);
    }
  });
});
