import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: vi.fn(async () => undefined) };
});

import { GET as readyGET } from "@/app/api/ready/route";
import { checkReadiness } from "@/server/readiness";

const ENV_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
] as const;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("/api/ready readiness probe", () => {
  it("returns 200 ready when Supabase is configured and reachable, without exposing secrets", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_public_key";
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await readyGET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      status: "ready",
      checks: { supabase: { ok: true, configured: true } },
    });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("sb_publishable_public_key");
    expect(serialized).not.toContain("project.supabase.co");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://project.supabase.co/auth/v1/health",
      expect.objectContaining({
        headers: expect.objectContaining({ apikey: "sb_publishable_public_key" }),
      }),
    );
  });

  it("returns 503 degraded when Supabase is not configured or key is rejected", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_secret_do_not_expose";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await readyGET();
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({
      status: "degraded",
      checks: { supabase: { ok: false, configured: false } },
    });
    expect(JSON.stringify(body)).not.toContain("sb_secret_do_not_expose");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 503 degraded when the Supabase health check fails or throws", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_public_key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 503 })),
    );
    await expect(checkReadiness()).resolves.toMatchObject({
      status: "degraded",
      httpStatus: 503,
      checks: { supabase: { ok: false, configured: true } },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("timeout");
      }),
    );
    await expect(checkReadiness()).resolves.toMatchObject({
      status: "degraded",
      httpStatus: 503,
    });
  });
});
