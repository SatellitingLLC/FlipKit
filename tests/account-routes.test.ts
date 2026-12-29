import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AppError, ProviderNotConfiguredError, UnauthorizedError } from "@/lib/errors";
const mocks = vi.hoisted(() => ({
  requireServerUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  exportAccountData: vi.fn(),
  eraseAccountData: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ requireServerUser: mocks.requireServerUser }));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: mocks.createSupabaseAdminClient,
}));
vi.mock("@/server/account", () => ({
  exportAccountData: mocks.exportAccountData,
  eraseAccountData: mocks.eraseAccountData,
}));
import { GET as exportGET } from "@/app/api/account/export/route";
import { DELETE as accountDELETE } from "@/app/api/account/route";
const USER = { id: "user-1", email: "seller@example.com" };
const SUPABASE = { from: vi.fn() };
const lastLog = (spy: ReturnType<typeof vi.spyOn>) =>
  spy.mock.calls.at(-1)?.[0] as string;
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
  it("requires auth and exports own data with request id and hashed-user audit", async () => {
    mocks.requireServerUser.mockRejectedValueOnce(new UnauthorizedError());
    const unauthorized = await exportGET(
      new NextRequest("https://app.example/api/account/export"),
    );
    expect(unauthorized.status).toBe(401);
    expect((await unauthorized.json()).error.code).toBe("UNAUTHORIZED");
    mocks.exportAccountData.mockResolvedValue({
      formatVersion: 1,
      items: [{ id: "item-1" }],
      photos: [],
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
      ebayConnections: [],
    });
    expect(mocks.exportAccountData).toHaveBeenCalledWith(SUPABASE, USER);
    const logged = lastLog(infoSpy);
    expect(logged).toContain('"event":"account.export"');
    expect(logged).toContain('"requestId":"req-export-0001"');
    expect(logged).toContain('"result":"success"');
    expect(logged).not.toContain(USER.id);
  });
});
describe("DELETE /api/account", () => {
  const request = (body: unknown) =>
    new NextRequest("https://app.example/api/account", {
      method: "DELETE",
      headers: { "content-type": "application/json", "x-request-id": "req-delete-0001" },
      body: JSON.stringify(body),
    });
  it("requires explicit DELETE confirmation and rejects unknown fields", async () => {
    expect((await accountDELETE(request({ confirmation: "yes" }))).status).toBe(400);
    expect(
      (await accountDELETE(request({ confirmation: "DELETE", userId: "x" }))).status,
    ).toBe(400);
    expect(mocks.createSupabaseAdminClient).not.toHaveBeenCalled();
    expect(mocks.eraseAccountData).not.toHaveBeenCalled();
  });
  it("fails closed without secret-key credentials before touching data", async () => {
    mocks.createSupabaseAdminClient.mockImplementationOnce(() => {
      throw new ProviderNotConfiguredError(
        "Account deletion requires SUPABASE_SECRET_KEY.",
      );
    });
    const response = await accountDELETE(request({ confirmation: "DELETE" }));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(body.error.message).toContain("SUPABASE_SECRET_KEY");
    expect(mocks.eraseAccountData).not.toHaveBeenCalled();
    expect(lastLog(infoSpy)).toContain('"result":"PROVIDER_NOT_CONFIGURED"');
  });
  it("erases only the authenticated user's account and writes an audit log", async () => {
    mocks.eraseAccountData.mockResolvedValue({ storageObjectsRemoved: 2 });
    const response = await accountDELETE(request({ confirmation: "DELETE" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBe("req-delete-0001");
    expect(await response.json()).toMatchObject({ deleted: true });
    expect(mocks.eraseAccountData).toHaveBeenCalledWith(
      expect.objectContaining({ user: USER }),
    );
    const logged = lastLog(infoSpy);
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
    expect((await accountDELETE(request({ confirmation: "DELETE" }))).status).toBe(502);
    expect(lastLog(infoSpy)).toContain('"result":"ACCOUNT_STORAGE_CLEANUP_FAILED"');
  });
});
