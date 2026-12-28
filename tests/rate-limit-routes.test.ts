import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireServerUser: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: vi.fn(async () => undefined),
    after: vi.fn(),
  };
});

vi.mock("@/lib/supabase/server", () => ({
  requireServerUser: (...args: unknown[]) => mocks.requireServerUser(...args),
}));

vi.mock("@/server/providers", () => ({
  resolveAiProvider: vi.fn(),
  resolveListingProvider: vi.fn(),
  resolveResearchProvider: vi.fn(),
}));

import { POST as analyzePOST } from "@/app/api/ai/analyze/route";
import { POST as captureProcessPOST } from "@/app/api/capture/process/route";
import { POST as generatePOST } from "@/app/api/listings/generate/route";
import { POST as researchPOST } from "@/app/api/research/route";
import { POST as enhancePOST } from "@/app/api/images/enhance/route";

const routes = [
  ["ai/analyze", analyzePOST, "ai_analyze"],
  ["capture/process", captureProcessPOST, "capture_process"],
  ["listings/generate", generatePOST, "listings_generate"],
  ["research", researchPOST, "research"],
  ["images/enhance", enhancePOST, "image_enhance"],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireServerUser.mockResolvedValue({
    supabase: { rpc: (...args: unknown[]) => mocks.rpc(...args) },
    user: { id: "user-1" },
  });
});

describe("paid/external route rate limiting", () => {
  for (const [name, handler, bucket] of routes) {
    it(`${name} returns 429 with Retry-After when the per-user quota is exhausted`, async () => {
      mocks.rpc.mockResolvedValueOnce({
        data: [{ allowed: false, retry_after_seconds: 120, remaining: 0 }],
        error: null,
      });
      const response = await handler(
        new Request(`https://app.example/api/${name}`, {
          method: "POST",
          body: "{}",
        }),
      );
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("120");
      expect(await response.json()).toEqual({
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests. Try again later.",
        },
      });
      expect(mocks.rpc).toHaveBeenCalledWith("consume_api_rate_limit", {
        p_bucket: bucket,
        p_limit: expect.any(Number),
        p_window_seconds: 3600,
      });
    });

    it(`${name} fails closed when the rate limit RPC errors`, async () => {
      mocks.rpc.mockResolvedValueOnce({
        data: null,
        error: { message: "rpc unavailable" },
      });
      const response = await handler(
        new Request(`https://app.example/api/${name}`, {
          method: "POST",
          body: "{}",
        }),
      );
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        error: { code: "RATE_LIMIT_UNAVAILABLE" },
      });
    });

    it(`${name} continues to validation after the rate limit allows the request`, async () => {
      mocks.rpc.mockResolvedValueOnce({
        data: [{ allowed: true, retry_after_seconds: 0, remaining: 19 }],
        error: null,
      });
      const response = await handler(
        new Request(`https://app.example/api/${name}`, {
          method: "POST",
          body: "not-json",
        }),
      );
      expect(response.status).toBe(400);
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
    });
  }
});
