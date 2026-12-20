import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { exchangeCodeForSession: mocks.exchangeCodeForSession },
  }),
}));

import { GET } from "@/app/auth/callback/route";

const ORIGIN = "https://app.flipkit.example";

beforeEach(() => {
  mocks.exchangeCodeForSession.mockReset();
});

describe("GET /auth/callback", () => {
  it("redirects with missing_code when no code is provided", async () => {
    const response = await GET(new Request(`${ORIGIN}/auth/callback`));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/login?error=missing_code`);
  });

  it("exchanges the PKCE code and redirects to a safe same-origin next path", async () => {
    mocks.exchangeCodeForSession.mockResolvedValueOnce({ error: null });
    const response = await GET(
      new Request(
        `${ORIGIN}/auth/callback?code=pkce-code&next=${encodeURIComponent("/ebay?tab=active#listings")}`,
      ),
    );
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith("pkce-code");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/ebay?tab=active#listings`);
  });

  it("rejects hostile next targets and auth exchange errors", async () => {
    mocks.exchangeCodeForSession.mockResolvedValueOnce({ error: null });
    const hostile = await GET(
      new Request(
        `${ORIGIN}/auth/callback?code=ok&next=${encodeURIComponent("/\\attacker.example/path")}`,
      ),
    );
    expect(hostile.headers.get("location")).toBe(`${ORIGIN}/`);

    mocks.exchangeCodeForSession.mockResolvedValueOnce({ error: { message: "bad" } });
    const failed = await GET(new Request(`${ORIGIN}/auth/callback?code=expired`));
    expect(failed.status).toBe(307);
    expect(failed.headers.get("location")).toBe(`${ORIGIN}/login?error=auth`);
  });

  it("fails closed with config error when the Supabase exchange throws", async () => {
    mocks.exchangeCodeForSession.mockRejectedValueOnce(new Error("network"));
    const response = await GET(new Request(`${ORIGIN}/auth/callback?code=ok`));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/login?error=config`);
  });
});
