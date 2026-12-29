import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderNotConfiguredError, UnauthorizedError } from "@/lib/errors";
import type { InventoryItem } from "@/features/inventory/types";
import { buildSampleItem, SAMPLE_ITEM_IDS } from "./helpers/sample-item";

const mocks = vi.hoisted(() => ({
  requireServerUser: vi.fn(),
  rpc: vi.fn(),
  after: vi.fn(),
  inventoryGet: vi.fn(),
  inventoryUpdate: vi.fn(),
  claimCaptureProcessing: vi.fn(),
  processPendingCapture: vi.fn(),
  resolveAiProvider: vi.fn(),
  resolveResearchProvider: vi.fn(),
  resolveListingProvider: vi.fn(),
  getEbayAppConfig: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: (task: unknown) => mocks.after(task),
  };
});

vi.mock("@/lib/supabase/server", () => ({
  requireServerUser: (...args: unknown[]) => mocks.requireServerUser(...args),
}));

vi.mock("@/features/inventory/supabase-repository", () => ({
  SupabaseInventoryRepository: class {
    get(...args: unknown[]) {
      return mocks.inventoryGet(...args);
    }
    update(...args: unknown[]) {
      return mocks.inventoryUpdate(...args);
    }
    claimCaptureProcessing(...args: unknown[]) {
      return mocks.claimCaptureProcessing(...args);
    }
  },
}));

vi.mock("@/features/photos/supabase-repository", () => ({
  SupabasePhotoRepository: class {},
}));

vi.mock("@/lib/config/server", () => ({
  getEbayAppConfig: (...args: unknown[]) => mocks.getEbayAppConfig(...args),
}));

vi.mock("@/server/ebay/stock-photos", () => ({
  EbayStockPhotoProvider: class {
    readonly id = "ebay_stock_photos";
    readonly label = "eBay product photos";
    async fetchStockPhotos() {
      return [];
    }
  },
}));

vi.mock("@/server/providers", () => ({
  resolveAiProvider: (...args: unknown[]) => mocks.resolveAiProvider(...args),
  resolveResearchProvider: (...args: unknown[]) => mocks.resolveResearchProvider(...args),
  resolveListingProvider: (...args: unknown[]) => mocks.resolveListingProvider(...args),
}));

vi.mock("@/server/capture/process-capture", () => ({
  processPendingCapture: (...args: unknown[]) => mocks.processPendingCapture(...args),
}));

import { maxDuration, POST } from "@/app/api/capture/process/route";

const USER_ID = "user-1";
const ITEM_ID = SAMPLE_ITEM_IDS.camera;
const NOW = new Date("2026-12-18T12:00:00.000Z");

function makeItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  const base = buildSampleItem(
    {
      key: "camera",
      id: ITEM_ID,
      slug: "camera",
      hint: "Nikon camera",
      costBasisCents: 6500,
      status: "analyzing",
      daysAgo: 1,
    },
    USER_ID,
    NOW,
  );
  return {
    ...base,
    status: "analyzing",
    processingStage: "queued",
    processingError: null,
    processingWarnings: [],
    autoEnhance: false,
    ...overrides,
  };
}

function makeRequest(body: unknown): Request {
  return new Request("https://app.example/api/capture/process", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const aiProvider = { id: "ai", label: "AI provider", analyze: vi.fn() };
const researchProvider = { id: "research", label: "Research", research: vi.fn() };
const listingProvider = { id: "listing", label: "Listing", generate: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireServerUser.mockResolvedValue({
    supabase: { rpc: (...args: unknown[]) => mocks.rpc(...args) },
    user: { id: USER_ID },
  });
  mocks.rpc.mockResolvedValue({
    data: [{ allowed: true, retry_after_seconds: 0, remaining: 4 }],
    error: null,
  });
  mocks.getEbayAppConfig.mockReturnValue({ researchConfigured: false });
  mocks.resolveAiProvider.mockReturnValue(aiProvider);
  mocks.resolveResearchProvider.mockReturnValue(researchProvider);
  mocks.resolveListingProvider.mockReturnValue(listingProvider);
  mocks.inventoryGet.mockResolvedValue(makeItem());
  mocks.inventoryUpdate.mockResolvedValue(makeItem());
  mocks.claimCaptureProcessing.mockResolvedValue(null);
  mocks.processPendingCapture.mockResolvedValue({ processed: true, warnings: [] });
  mocks.after.mockImplementation(() => undefined);
});

describe("POST /api/capture/process", () => {
  it("requires authentication before rate limiting or loading items", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: "UNAUTHORIZED", message: "Sign in to continue." },
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.inventoryGet).not.toHaveBeenCalled();
  });

  it("rejects non-strict or invalid JSON bodies", async () => {
    let response = await POST(makeRequest({ itemId: ITEM_ID, extra: true }));
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
    expect(mocks.inventoryGet).not.toHaveBeenCalled();
    expect(mocks.resolveAiProvider).not.toHaveBeenCalled();

    response = await POST(
      new Request("https://app.example/api/capture/process", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    );
    expect(response.status).toBe(400);
    expect(mocks.inventoryGet).not.toHaveBeenCalled();
  });

  it("returns 404 for missing or cross-user items", async () => {
    mocks.inventoryGet.mockResolvedValueOnce(null);
    const response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe("NOT_FOUND");
    expect(mocks.inventoryGet).toHaveBeenCalledWith(USER_ID, ITEM_ID);
    expect(mocks.claimCaptureProcessing).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("returns started:false for non-analyzing items without resolving providers", async () => {
    mocks.inventoryGet.mockResolvedValueOnce(
      makeItem({ status: "ready", processingStage: null }),
    );
    const response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      started: false,
      itemId: ITEM_ID,
      status: "ready",
    });
    expect(mocks.resolveAiProvider).not.toHaveBeenCalled();
    expect(mocks.claimCaptureProcessing).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("claims queued items atomically with a stale threshold and returns started:false when not claimed", async () => {
    const before = Date.now();
    const response = await POST(makeRequest({ itemId: ITEM_ID }));
    const after = Date.now();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ started: false, itemId: ITEM_ID });
    expect(mocks.claimCaptureProcessing).toHaveBeenCalledTimes(1);
    const [userId, itemId, claimInput] = mocks.claimCaptureProcessing.mock.calls[0]!;
    expect(userId).toBe(USER_ID);
    expect(itemId).toBe(ITEM_ID);
    expect(claimInput).toMatchObject({
      stages: ["queued"],
      nextStage: "starting",
    });
    const staleMs = Date.parse(claimInput.staleBeforeIso);
    expect(Number.isFinite(staleMs)).toBe(true);
    expect(staleMs).toBeGreaterThanOrEqual(before - 10 * 60_000 - 1000);
    expect(staleMs).toBeLessThanOrEqual(after - 10 * 60_000 + 1000);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("reclaims stale starting/enhancing items but rejects fresh running stages", async () => {
    const runScenario = async (item: InventoryItem) => {
      let current = item;
      mocks.inventoryGet.mockResolvedValue(item);
      mocks.claimCaptureProcessing.mockImplementation(
        (
          userId: string,
          itemId: string,
          input: {
            stages: string[];
            nextStage: string;
            staleBeforeIso?: string;
          },
        ) => {
          if (
            userId !== current.userId ||
            itemId !== current.id ||
            current.status !== "analyzing"
          ) {
            return Promise.resolve(null);
          }
          const stageMatches = input.stages.includes(current.processingStage ?? "");
          const stale = Boolean(
            input.staleBeforeIso &&
            current.processingStage !== null &&
            current.updatedAt < input.staleBeforeIso,
          );
          if (!stageMatches && !stale) return Promise.resolve(null);
          current = {
            ...current,
            processingStage: input.nextStage,
            updatedAt: new Date().toISOString(),
          };
          return Promise.resolve(current);
        },
      );
      return POST(makeRequest({ itemId: ITEM_ID }));
    };

    const staleStamp = new Date(Date.now() - 20 * 60_000).toISOString();
    for (const stage of ["starting", "enhancing"]) {
      mocks.after.mockClear();
      const response = await runScenario(
        makeItem({ processingStage: stage, updatedAt: staleStamp }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ started: true, itemId: ITEM_ID });
      expect(mocks.after).toHaveBeenCalledTimes(1);
    }

    mocks.after.mockClear();
    const freshResponse = await runScenario(
      makeItem({
        processingStage: "enhancing",
        updatedAt: new Date().toISOString(),
      }),
    );
    expect(freshResponse.status).toBe(200);
    expect(await freshResponse.json()).toEqual({ started: false, itemId: ITEM_ID });
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("schedules one background worker only after claim and maps worker rate-limit kinds", async () => {
    expect(maxDuration).toBe(300);
    const tasks: Array<() => void | Promise<void>> = [];
    mocks.after.mockImplementation((task: () => void | Promise<void>) => {
      tasks.push(task);
    });
    const item = makeItem();
    mocks.inventoryGet.mockResolvedValueOnce(item);
    mocks.claimCaptureProcessing.mockResolvedValueOnce({
      ...item,
      processingStage: "starting",
    });

    const response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ started: true, itemId: ITEM_ID });
    expect(mocks.rpc).toHaveBeenCalledWith("consume_api_rate_limit", {
      p_bucket: "capture_process",
      p_limit: expect.any(Number),
      p_window_seconds: 3600,
    });
    expect(tasks).toHaveLength(1);
    expect(mocks.processPendingCapture).not.toHaveBeenCalled();

    await tasks[0]!();
    expect(mocks.processPendingCapture).toHaveBeenCalledTimes(1);
    const [deps, workerInput] = mocks.processPendingCapture.mock.calls[0]!;
    expect(workerInput).toEqual({ userId: USER_ID, itemId: ITEM_ID });
    expect(deps.ai).toBe(aiProvider);
    expect(deps.research).toBe(researchProvider);
    expect(deps.listing).toBe(listingProvider);
    expect(deps.stockPhotos).toBeUndefined();
    expect(deps.inventory).toBeDefined();
    expect(deps.photos).toBeDefined();

    mocks.rpc.mockClear();
    await deps.enforceRateLimit("analysis");
    await deps.enforceRateLimit("research");
    await deps.enforceRateLimit("listing");
    await deps.enforceRateLimit("imageEnhance");
    expect(mocks.rpc.mock.calls.map((call) => call[1].p_bucket)).toEqual([
      "ai_analyze",
      "research",
      "listings_generate",
      "image_enhance",
    ]);
  });

  it("wires the stock photo provider when eBay research credentials are configured", async () => {
    const tasks: Array<() => void | Promise<void>> = [];
    mocks.after.mockImplementation((task: () => void | Promise<void>) => {
      tasks.push(task);
    });
    mocks.getEbayAppConfig.mockReturnValueOnce({
      environment: "sandbox",
      researchConfigured: true,
      clientId: "sandbox-client-id",
      clientSecret: "sandbox-client-secret",
      marketplaceId: "EBAY_US",
    });
    const item = makeItem();
    mocks.inventoryGet.mockResolvedValueOnce(item);
    mocks.claimCaptureProcessing.mockResolvedValueOnce({
      ...item,
      processingStage: "starting",
    });

    const response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(200);
    expect(tasks).toHaveLength(1);
    await tasks[0]!();
    const [deps] = mocks.processPendingCapture.mock.calls[0]!;
    expect(deps.stockPhotos).toBeDefined();
    expect(deps.stockPhotos.id).toBe("ebay_stock_photos");
  });

  it("swallows background worker failures safely", async () => {
    const tasks: Array<() => void | Promise<void>> = [];
    mocks.after.mockImplementation((task: () => void | Promise<void>) => {
      tasks.push(task);
    });
    const item = makeItem();
    mocks.inventoryGet.mockResolvedValueOnce(item);
    mocks.claimCaptureProcessing.mockResolvedValueOnce({
      ...item,
      processingStage: "starting",
    });
    mocks.processPendingCapture.mockRejectedValueOnce(new Error("Worker exploded"));

    const response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(200);
    expect(tasks).toHaveLength(1);
    await expect(tasks[0]!()).resolves.toBeUndefined();
  });

  it("marks the item as draft with a truncated error when provider resolution fails", async () => {
    const longMessage = `AI provider is not configured. ${"x".repeat(1500)}`;
    mocks.resolveAiProvider.mockImplementationOnce(() => {
      throw new ProviderNotConfiguredError(longMessage);
    });
    const item = makeItem();
    mocks.inventoryGet.mockResolvedValueOnce(item);
    mocks.inventoryUpdate.mockResolvedValueOnce({ ...item, status: "draft" });

    const response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(mocks.inventoryUpdate).toHaveBeenCalledWith(USER_ID, ITEM_ID, {
      status: "draft",
      processingStage: null,
      processingError: longMessage.slice(0, 1000),
    });
    expect(mocks.claimCaptureProcessing).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("still returns the provider error if best-effort draft recovery fails", async () => {
    mocks.resolveResearchProvider.mockImplementationOnce(() => {
      throw new ProviderNotConfiguredError("Live eBay research is not configured.");
    });
    mocks.inventoryUpdate.mockRejectedValueOnce(new Error("Database unavailable"));

    const response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(mocks.claimCaptureProcessing).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After and 503 when the rate limiter fails closed", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: [{ allowed: false, retry_after_seconds: 120, remaining: 0 }],
      error: null,
    });
    let response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("120");
    expect(await response.json()).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." },
    });
    expect(mocks.inventoryGet).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();

    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "rpc unavailable" },
    });
    response = await POST(makeRequest({ itemId: ITEM_ID }));
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("RATE_LIMIT_UNAVAILABLE");
    expect(mocks.inventoryGet).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });
});
