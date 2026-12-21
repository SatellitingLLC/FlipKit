import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

describe("security headers", () => {
  it("sets CSP and explicit HSTS alongside existing headers", async () => {
    const entries = await nextConfig.headers?.();
    expect(entries).toBeDefined();
    const headers = new Map(
      (entries ?? []).flatMap((entry) => entry.headers).map((h) => [h.key, h.value]),
    );
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains; preload",
    );
    const csp = headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("https://*.supabase.co");
    expect(csp).toContain("wss://*.supabase.co");
    expect(csp).toContain("img-src 'self' data: blob: https://*.supabase.co");
    expect(csp).toContain("connect-src 'self' https://*.supabase.co wss://*.supabase.co");
    expect(csp).not.toContain("unsafe-eval");
  });

  it("keeps the eBay authorization callback response out of shared caches and indexes", async () => {
    const entries = (await nextConfig.headers?.()) ?? [];
    const callback = entries.find((entry) => entry.source === "/ebay/callback");
    const headers = new Map(
      (callback?.headers ?? []).map((header) => [header.key, header.value]),
    );
    expect(headers.get("Cache-Control")).toBe("private, no-store");
    expect(headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });
});
