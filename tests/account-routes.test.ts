import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AppError, ProviderNotConfiguredError, UnauthorizedError } from "@/lib/errors";

const mocks = vi.hoisted(() => ({
  requireServerUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  exportAccountData: vi.fn(),
  eraseAccountData: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: vi.fn(async () => undefined),
  };
});

vi.mock("@/lib/supabase/server", () => ({
  requireServerUser: (...args: unknown[]) => mocks.requireServerUser(...args),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mocks.createSupabaseAdminClient(),
}));

vi.mock("@/server/account", () => ({
  exportAccountData: (...args: unknown[]) => mocks.exportAccountData(...args),
  eraseAccountData: (...args: unknown[]) => mocks.eraseAccountData(...args),
}));

import { GET as exportGET } from "@/app/api/account/export/route";
import { DELETE as accountDELETE } from "@/app/api/account/route";

const USER = { id: "user-1", email: "seller@example.com" };
const SUPABASE = { from: vi.fn() };

let infoSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
  mocks.requireServerUser.mockResolvedValue({ supabase: SUPABASE, user: USER });
  mocks.createSupabaseAdminClient.mockReturnValue({ auth: { admin: {} } });
});

afterEach(() => {
  infoSpy.mockRestore();
});

describe("GET /api/account/export", () => {
  it("requires authentication", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const response = await exportGET(
      new NextRequest("https://app.example/api/account/export"),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: "UNAUTHORIZED", message: "Sign in to continue." },
    });
  });

  it("exports own data with request id and hashed-user audit log", async () => {
    mocks.exportAccountData.mockResolvedValue({
      formatVersion: 1,
      exportedAt: "2026-12-19T00:00:00.000Z",
      user: { id: USER.id, email: USER.email },
      settings: { displayName: "Seller" },
      items: [{ id: "item-1" }],
      photos: [{ id: "photo-1", signedUrlExpiresInSeconds: 3600 }],
      ebayConnections: [],
    });
    const response = await exportGET(
      new NextRequest("https://app.example/api/account/export", {
        headers: { "x-request-id": "req-export-0001" },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toBe("req-export-0001");
    expect(await response.json()).toMatchObject({
      formatVersion: 1,
      user: { id: USER.id },
      items: [{ id: "item-1" }],
      ebayConnections: [],
    });
    expect(mocks.exportAccountData).toHaveBeenCalledWith(SUPABASE, USER);
    const logged = infoSpy.mock.calls.at(-1)?.[0] as string;
    expect(logged).toContain('"event":"account.export"');
    expect(logged).toContain('"requestId":"req-export-0001"');
    expect(logged).toContain('"result":"success"');
    expect(logged).not.toContain(USER.id);
  });
});

describe("DELETE /api/account", () => {
  const requestWithBody = (body: unknown) =>
    new NextRequest("https://app.example/api/account", {
      method: "DELETE",
      headers: {
        "content-type": "application/json",
        "x-request-id": "req-delete-0001",
      },
      body: JSON.stringify(body),
    });

  it("requires explicit DELETE confirmation and rejects unknown fields", async () => {
    let response = await accountDELETE(requestWithBody({ confirmation: "yes" }));
    expect(response.status).toBe(400);
    expect(mocks.createSupabaseAdminClient).not.toHaveBeenCalled();
    expect(mocks.eraseAccountData).not.toHaveBeenCalled();

    response = await accountDELETE(
      requestWithBody({ confirmation: "DELETE", userId: "someone-else" }),
    );
    expect(response.status).toBe(400);
    expect(mocks.eraseAccountData).not.toHaveBeenCalled();
  });

  it("fails closed without secret-key credentials before touching data", async () => {
    mocks.createSupabaseAdminClient.mockImplementationOnce(() => {
      throw new ProviderNotConfiguredError(
        "Account deletion requires SUPABASE_SECRET_KEY.",
      );
    });
    const response = await accountDELETE(requestWithBody({ confirmation: "DELETE" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        message: "Account deletion requires SUPABASE_SECRET_KEY.",
      },
    });
    expect(mocks.eraseAccountData).not.toHaveBeenCalled();
    expect(infoSpy.mock.calls.at(-1)?.[0]).toContain(
      '"result":"PROVIDER_NOT_CONFIGURED"',
    );
  });

  it("erases only the authenticated user's account and writes an audit log", async () => {
    mocks.eraseAccountData.mockResolvedValue({
      storageObjectsRemoved: 2,
      rowsDeleted: {
        photos: true,
        items: true,
        settings: true,
        ebayConnections: true,
      },
      authUserDeleted: true,
    });
    const response = await accountDELETE(requestWithBody({ confirmation: "DELETE" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBe("req-delete-0001");
    expect(await response.json()).toMatchObject({ deleted: true });
    expect(mocks.eraseAccountData).toHaveBeenCalledWith(
      expect.objectContaining({ user: USER }),
    );
    const logged = infoSpy.mock.calls.at(-1)?.[0] as string;
    expect(logged).toContain('"event":"account.erasure"');
    expect(logged).toContain('"result":"success"');
    expect(logged).not.toContain(USER.id);
  });

  it("surfaces storage cleanup failures safely", async () => {
    mocks.eraseAccountData.mockRejectedValueOnce(
      new AppError("Photo storage cleanup failed.", {
        code: "ACCOUNT_STORAGE_CLEANUP_FAILED",
        status: 502,
      }),
    );
    const response = await accountDELETE(requestWithBody({ confirmation: "DELETE" }));
    expect(response.status).toBe(502);
    expect(infoSpy.mock.calls.at(-1)?.[0]).toContain(
      '"result":"ACCOUNT_STORAGE_CLEANUP_FAILED"',
    );
  });
});
