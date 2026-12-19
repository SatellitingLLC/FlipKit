import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  supabaseConfig: {
    url: "https://project.supabase.co",
    anonKey: "anon-key",
  } as { url: string; anonKey: string } | null,
  user: { id: "user-1" } as { id: string } | null,
}));

vi.mock("@/lib/config/server", () => ({
  getSupabaseConfig: () => state.supabaseConfig,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
    },
  }),
}));

import { proxy } from "@/proxy";

const ORIGIN = "https://app.flipkit.example";

beforeEach(() => {
  state.supabaseConfig = {
    url: "https://project.supabase.co",
    anonKey: "anon-key",
  };
  state.user = { id: "user-1" };
});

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

describe("proxy always-deployed Supabase auth gate", () => {
  it("redirects unauthenticated page requests to login and returns 401 for API routes", async () => {
    state.user = null;
    const pageRequest = new NextRequest(`${ORIGIN}/ebay?tab=active`);
    const pageResponse = await proxy(pageRequest);
    expect(pageResponse.status).toBe(307);
    expect(pageResponse.headers.get("location")).toBe(
      `${ORIGIN}/login?next=${encodeURIComponent("/ebay?tab=active")}`,
    );

    const apiRequest = new NextRequest(`${ORIGIN}/api/ebay/listings`);
    const apiResponse = await proxy(apiRequest);
    expect(apiResponse.status).toBe(401);
    await expect(apiResponse.json()).resolves.toMatchObject({
      error: { code: "UNAUTHORIZED" },
    });
  });

  it("fails closed for API routes when Supabase configuration is missing while allowing public paths", async () => {
    state.supabaseConfig = null;
    const apiRequest = new NextRequest(`${ORIGIN}/api/ebay/listings`);
    const apiResponse = await proxy(apiRequest);
    expect(apiResponse.status).toBe(503);
    await expect(apiResponse.json()).resolves.toMatchObject({
      error: { code: "SUPABASE_NOT_CONFIGURED" },
    });

    const publicRequest = new NextRequest(`${ORIGIN}/login`);
    const publicResponse = await proxy(publicRequest);
    expect(publicResponse.status).toBe(200);

    const pageRequest = new NextRequest(`${ORIGIN}/inventory`);
    const pageResponse = await proxy(pageRequest);
    expect(pageResponse.status).toBe(307);
    expect(pageResponse.headers.get("location")).toBe(`${ORIGIN}/login?error=config`);
  });
});
