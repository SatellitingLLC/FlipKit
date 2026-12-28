import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  supabaseConfig: {
    url: "https://project.supabase.co",
    anonKey: "anon-key",
  } as { url: string; anonKey: string } | null,
  user: { id: "user-1" } as { id: string } | null,
  refreshSession: false,
}));

vi.mock("@/lib/config/server", () => ({
  getSupabaseConfig: () => state.supabaseConfig,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    options?: {
      cookies?: {
        setAll?: (
          cookies: Array<{
            name: string;
            value: string;
            options?: Record<string, unknown>;
          }>,
        ) => void;
      };
    },
  ) => ({
    auth: {
      getUser: async () => {
        if (state.refreshSession) {
          options?.cookies?.setAll?.([
            {
              name: "sb-access-token",
              value: "refreshed-session",
              options: { path: "/", httpOnly: true, sameSite: "lax" },
            },
          ]);
        }
        return { data: { user: state.user } };
      },
    },
  }),
}));

import { proxy } from "@/proxy";

const ORIGIN = "https://app.flipkit.example";
const PUBLIC_SHARE_TOKEN = "123e4567-e89b-42d3-a456-426614174000";

beforeEach(() => {
  state.supabaseConfig = {
    url: "https://project.supabase.co",
    anonKey: "anon-key",
  };
  state.user = { id: "user-1" };
  state.refreshSession = false;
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

  it("copies refreshed Supabase Set-Cookie headers onto the authenticated login redirect", async () => {
    state.refreshSession = true;
    const request = new NextRequest(
      `${ORIGIN}/login?next=${encodeURIComponent("/inventory")}`,
    );
    const response = await proxy(request);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/inventory`);
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("sb-access-token=refreshed-session");
    expect(setCookie.toLowerCase()).toContain("httponly");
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

    for (const path of ["/ebay/callback?code=abc", "/privacy"]) {
      const publicPage = new NextRequest(`${ORIGIN}${path}`);
      const publicResponse = await proxy(publicPage);
      expect(publicResponse.status).toBe(200);
    }

    for (const path of [
      `/api/public/share/${PUBLIC_SHARE_TOKEN}/ebay`,
      `/api/public/share/${PUBLIC_SHARE_TOKEN}/facebook/photos/photo-1`,
      "/api/ebay/account-deletion",
    ]) {
      const publicApiRequest = new NextRequest(`${ORIGIN}${path}`);
      const publicApiResponse = await proxy(publicApiRequest);
      expect(publicApiResponse.status).toBe(200);
    }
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

    for (const path of ["/ebay/callback", "/privacy"]) {
      const callbackRequest = new NextRequest(`${ORIGIN}${path}`);
      const callbackResponse = await proxy(callbackRequest);
      expect(callbackResponse.status).toBe(200);
    }

    for (const path of [
      `/api/public/share/${PUBLIC_SHARE_TOKEN}/ebay`,
      `/api/public/share/${PUBLIC_SHARE_TOKEN}/facebook/photos/photo-1`,
      "/api/ebay/account-deletion",
    ]) {
      const publicApiRequest = new NextRequest(`${ORIGIN}${path}`);
      const publicApiResponse = await proxy(publicApiRequest);
      expect(publicApiResponse.status).toBe(200);
    }

    const pageRequest = new NextRequest(`${ORIGIN}/inventory`);
    const pageResponse = await proxy(pageRequest);
    expect(pageResponse.status).toBe(307);
    expect(pageResponse.headers.get("location")).toBe(`${ORIGIN}/login?error=config`);
  });
});
