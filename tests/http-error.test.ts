import { describe, expect, it } from "vitest";
import { AppError, RateLimitError } from "@/lib/errors";
import { EbayRateLimitError } from "@/server/ebay/client";
import { jsonError } from "@/server/http";

describe("jsonError Retry-After header support", () => {
  it("emits Retry-After for local rate limit errors", async () => {
    const response = jsonError(new RateLimitError(90));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("90");
    await expect(response.json()).resolves.toEqual({
      error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." },
    });
  });

  it("preserves a safe eBay 429 retry-after value from EbayRateLimitError", async () => {
    const response = jsonError(new EbayRateLimitError("eBay publish failed (429)", "17"));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("17");
    expect(await response.json()).toMatchObject({
      error: { code: "PROVIDER_REQUEST_FAILED" },
    });
  });

  it("supports numeric or string retryAfter on any 429 AppError and strips control characters", async () => {
    const withNumber = Object.assign(
      new AppError("rate limited", { code: "CUSTOM_429", status: 429 }),
      { retryAfter: 42.2 },
    );
    expect(jsonError(withNumber).headers.get("retry-after")).toBe("43");

    const withUnsafe = Object.assign(
      new AppError("rate limited", { code: "CUSTOM_429", status: 429 }),
      { retryAfter: " 12\r\nX-Injected: yes " },
    );
    const response = jsonError(withUnsafe);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("12X-Injected: yes");
    expect(response.headers.get("x-injected")).toBeNull();

    const plain429 = new AppError("rate limited", { status: 429 });
    expect(jsonError(plain429).headers.get("retry-after")).toBeNull();
  });

  it("does not emit Retry-After for non-429 statuses", () => {
    const response = jsonError(
      Object.assign(new AppError("other", { status: 502 }), { retryAfter: "30" }),
    );
    expect(response.status).toBe(502);
    expect(response.headers.get("retry-after")).toBeNull();
  });
});
