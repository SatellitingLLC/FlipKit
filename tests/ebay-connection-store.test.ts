import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  disconnectEbayConnection,
  getEbayConnection,
  markEbayConnectionReconnectRequired,
  toEbayConnectionSummary,
  updateEbayConnectionSetup,
  upsertConnectedEbayConnection,
  type EbayConnectionRecord,
  type EbayConnectionSetupUpdate,
} from "@/server/ebay/connection-store";
import { EbayAccountAlreadyLinkedError } from "@/lib/errors";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CIPHERTEXT = "v1.iv-tag-ciphertext-do-not-expose";

type Filter = [operator: "eq" | "neq", column: string, value: unknown];

type RecordedCall = {
  table: string;
  action: "select" | "upsert" | "update";
  payload?: Record<string, unknown>;
  options?: unknown;
  select?: string;
  filters: Filter[];
};

type QueryResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

function makeSupabaseFake(
  respond: (
    call: RecordedCall,
    terminal: "single" | "maybeSingle",
  ) => QueryResult = () => ({ data: null, error: null }),
) {
  const calls: RecordedCall[] = [];

  const client = {
    from(table: string) {
      const call: RecordedCall = {
        table,
        action: "select",
        filters: [],
      };
      const builder = {
        select(columns?: string) {
          call.select = columns;
          return builder;
        },
        eq(column: string, value: unknown) {
          call.filters.push(["eq", column, value]);
          return builder;
        },
        neq(column: string, value: unknown) {
          call.filters.push(["neq", column, value]);
          return builder;
        },
        upsert(payload: Record<string, unknown>, options?: unknown) {
          call.action = "upsert";
          call.payload = payload;
          call.options = options;
          return builder;
        },
        update(payload: Record<string, unknown>) {
          call.action = "update";
          call.payload = payload;
          return builder;
        },
        async maybeSingle() {
          calls.push(call);
          return respond(call, "maybeSingle");
        },
        async single() {
          calls.push(call);
          return respond(call, "single");
        },
      };
      return builder;
    },
  };

  return {
    client: client as unknown as SupabaseClient,
    calls,
  };
}

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    user_id: USER_ID,
    environment: "sandbox",
    status: "connected",
    ebay_user_id: "ebay-seller-1",
    ebay_username: "seller_one",
    refresh_token_encrypted: CIPHERTEXT,
    refresh_token_expires_at: "2027-01-01T00:00:00.000Z",
    scopes: ["https://api.ebay.com/oauth/api_scope"],
    fulfillment_policy_id: "fulfill-1",
    free_shipping_fulfillment_policy_id: "fulfill-free-1",
    payment_policy_id: "payment-1",
    return_policy_id: "return-1",
    merchant_location_key: "loc-key-1",
    merchant_location_name: "Main shelf",
    connected_at: "2026-12-28T00:00:00.000Z",
    disconnected_at: null,
    created_at: "2026-12-28T00:00:00.000Z",
    updated_at: "2026-12-28T00:00:00.000Z",
    ...overrides,
  };
}

describe("getEbayConnection", () => {
  it("reads the user's environment-scoped row and maps all server fields", async () => {
    const fake = makeSupabaseFake(() => ({
      data: makeRow(),
      error: null,
    }));
    const record = await getEbayConnection(fake.client, USER_ID, "sandbox");

    expect(record).toEqual({
      userId: USER_ID,
      environment: "sandbox",
      status: "connected",
      ebayUserId: "ebay-seller-1",
      ebayUsername: "seller_one",
      refreshTokenEncrypted: CIPHERTEXT,
      refreshTokenExpiresAt: "2027-01-01T00:00:00.000Z",
      scopes: ["https://api.ebay.com/oauth/api_scope"],
      fulfillmentPolicyId: "fulfill-1",
      freeShippingFulfillmentPolicyId: "fulfill-free-1",
      paymentPolicyId: "payment-1",
      returnPolicyId: "return-1",
      merchantLocationKey: "loc-key-1",
      merchantLocationName: "Main shelf",
      connectedAt: "2026-12-28T00:00:00.000Z",
      disconnectedAt: null,
      createdAt: "2026-12-28T00:00:00.000Z",
      updatedAt: "2026-12-28T00:00:00.000Z",
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({
      table: "ebay_connections",
      action: "select",
      select: "*",
    });
    expect(fake.calls[0]!.filters).toEqual([
      ["eq", "user_id", USER_ID],
      ["eq", "environment", "sandbox"],
    ]);
  });

  it("returns null when no connection exists and throws on Supabase errors", async () => {
    const empty = makeSupabaseFake(() => ({ data: null, error: null }));
    await expect(
      getEbayConnection(empty.client, USER_ID, "production"),
    ).resolves.toBeNull();

    const failing = makeSupabaseFake(() => ({
      data: null,
      error: { message: "connection refused" },
    }));
    await expect(getEbayConnection(failing.client, USER_ID, "sandbox")).rejects.toThrow(
      "connection refused",
    );
  });

  it("maps malformed row values defensively", async () => {
    const fake = makeSupabaseFake(() => ({
      data: makeRow({
        scopes: "not-an-array",
        ebay_username: 42,
        refreshed_token_expires_at: "ignored",
      }),
      error: null,
    }));
    const record = await getEbayConnection(fake.client, USER_ID, "sandbox");
    expect(record?.scopes).toEqual([]);
    expect(record?.ebayUsername).toBeNull();

    const invalidStatus = makeSupabaseFake(() => ({
      data: makeRow({ status: "mystery" }),
      error: null,
    }));
    await expect(
      getEbayConnection(invalidStatus.client, USER_ID, "sandbox"),
    ).rejects.toThrow("invalid status");
  });
});

describe("upsertConnectedEbayConnection", () => {
  it("upserts active connected fields, clears disconnect state, and returns a record", async () => {
    const fake = makeSupabaseFake((call) => ({
      data: makeRow({ ...(call.payload ?? {}) }),
      error: null,
    }));
    const record = await upsertConnectedEbayConnection(fake.client, {
      userId: USER_ID,
      environment: "sandbox",
      ebayUserId: "ebay-seller-1",
      ebayUsername: "  seller_one  ",
      refreshTokenEncrypted: CIPHERTEXT,
      refreshTokenExpiresAt: "2027-01-01T00:00:00.000Z",
      scopes: ["scope-b", "scope-a", "scope-b", "  "],
      fulfillmentPolicyId: " fulfill-1 ",
      freeShippingFulfillmentPolicyId: "fulfill-free-1",
      paymentPolicyId: "payment-1",
      returnPolicyId: "return-1",
      merchantLocationKey: "loc-key-1",
      merchantLocationName: " Main shelf ",
    });

    expect(record).toMatchObject({
      userId: USER_ID,
      environment: "sandbox",
      status: "connected",
      ebayUserId: "ebay-seller-1",
      ebayUsername: "seller_one",
      refreshTokenEncrypted: CIPHERTEXT,
    });
    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call.table).toBe("ebay_connections");
    expect(call.action).toBe("upsert");
    expect(call.options).toEqual({ onConflict: "user_id,environment" });
    expect(call.select).toBe("*");
    expect(call.payload).toMatchObject({
      user_id: USER_ID,
      environment: "sandbox",
      status: "connected",
      ebay_user_id: "ebay-seller-1",
      ebay_username: "seller_one",
      refresh_token_encrypted: CIPHERTEXT,
      refresh_token_expires_at: "2027-01-01T00:00:00.000Z",
      scopes: ["scope-b", "scope-a"],
      fulfillment_policy_id: "fulfill-1",
      free_shipping_fulfillment_policy_id: "fulfill-free-1",
      payment_policy_id: "payment-1",
      return_policy_id: "return-1",
      merchant_location_key: "loc-key-1",
      merchant_location_name: "Main shelf",
      disconnected_at: null,
    });
    expect(call.payload).not.toHaveProperty("created_at");
    expect(typeof call.payload?.connected_at).toBe("string");
    expect(typeof call.payload?.updated_at).toBe("string");
    expect(call.payload?.connected_at).toBe(call.payload?.updated_at);
  });

  it("allows active setup statuses other than disconnected", async () => {
    const fake = makeSupabaseFake((call) => ({
      data: makeRow({ ...(call.payload ?? {}) }),
      error: null,
    }));
    await upsertConnectedEbayConnection(fake.client, {
      userId: USER_ID,
      environment: "production",
      status: "needs_setup",
      ebayUserId: "ebay-seller-2",
      refreshTokenEncrypted: CIPHERTEXT,
    });
    expect(fake.calls[0]!.payload).toMatchObject({
      environment: "production",
      status: "needs_setup",
      disconnected_at: null,
      scopes: [],
    });
  });

  it("maps Postgres unique violation 23505 to EbayAccountAlreadyLinkedError", async () => {
    const fake = makeSupabaseFake(() => ({
      data: null,
      error: {
        code: "23505",
        message:
          'duplicate key value violates unique constraint "ebay_connections_active_seller_idx"',
      },
    }));

    await expect(
      upsertConnectedEbayConnection(fake.client, {
        userId: USER_ID,
        environment: "sandbox",
        ebayUserId: "ebay-seller-1",
        refreshTokenEncrypted: CIPHERTEXT,
      }),
    ).rejects.toBeInstanceOf(EbayAccountAlreadyLinkedError);
    await expect(
      upsertConnectedEbayConnection(fake.client, {
        userId: USER_ID,
        environment: "sandbox",
        ebayUserId: "ebay-seller-1",
        refreshTokenEncrypted: CIPHERTEXT,
      }),
    ).rejects.toMatchObject({
      code: "EBAY_ACCOUNT_ALREADY_LINKED",
      status: 409,
    });
  });

  it("throws on other Supabase errors and rejects disconnected status", async () => {
    const failing = makeSupabaseFake(() => ({
      data: null,
      error: { code: "42501", message: "new row violates row-level security" },
    }));
    await expect(
      upsertConnectedEbayConnection(failing.client, {
        userId: USER_ID,
        environment: "sandbox",
        ebayUserId: "ebay-seller-1",
        refreshTokenEncrypted: CIPHERTEXT,
      }),
    ).rejects.toThrow("row-level security");

    const noData = makeSupabaseFake(() => ({ data: null, error: null }));
    await expect(
      upsertConnectedEbayConnection(noData.client, {
        userId: USER_ID,
        environment: "sandbox",
        ebayUserId: "ebay-seller-1",
        refreshTokenEncrypted: CIPHERTEXT,
      }),
    ).rejects.toThrow("Could not save the eBay connection.");

    const rejected = makeSupabaseFake();
    await expect(
      upsertConnectedEbayConnection(rejected.client, {
        userId: USER_ID,
        environment: "sandbox",
        status: "disconnected" as unknown as "connected",
        ebayUserId: "ebay-seller-1",
        refreshTokenEncrypted: CIPHERTEXT,
      }),
    ).rejects.toThrow("Invalid eBay connection status.");
    expect(rejected.calls).toHaveLength(0);
  });
});

describe("updateEbayConnectionSetup", () => {
  it("writes only whitelisted columns, normalizes values, and clears disconnect state when active", async () => {
    const fake = makeSupabaseFake((call) => ({
      data: makeRow({ ...(call.payload ?? {}) }),
      error: null,
    }));
    const patch = {
      status: "needs_setup",
      scopes: ["scope-a", "scope-a", " "],
      refreshTokenExpiresAt: "2027-02-01T00:00:00.000Z",
      ebayUsername: "  seller_two ",
      ebayUserId: " seller-2 ",
      refreshTokenEncrypted: "v1.new.encrypted",
      fulfillmentPolicyId: " f2 ",
      freeShippingFulfillmentPolicyId: null,
      paymentPolicyId: " p2 ",
      returnPolicyId: "",
      merchantLocationKey: " loc2 ",
      merchantLocationName: " Warehouse ",
      userId: "attacker",
      user_id: "attacker",
      environment: "production",
      created_at: "2000-01-01T00:00:00.000Z",
      connectedAt: "2000-01-01T00:00:00.000Z",
      disconnectedAt: "2000-01-01T00:00:00.000Z",
      refreshToken: "plaintext-token",
    } as unknown as EbayConnectionSetupUpdate;

    await updateEbayConnectionSetup(fake.client, USER_ID, "sandbox", patch);

    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call.table).toBe("ebay_connections");
    expect(call.action).toBe("update");
    expect(call.select).toBe("*");
    expect(call.filters).toEqual([
      ["eq", "user_id", USER_ID],
      ["eq", "environment", "sandbox"],
    ]);
    const payload = call.payload!;
    expect(Object.keys(payload).sort()).toEqual([
      "disconnected_at",
      "ebay_user_id",
      "ebay_username",
      "free_shipping_fulfillment_policy_id",
      "fulfillment_policy_id",
      "merchant_location_key",
      "merchant_location_name",
      "payment_policy_id",
      "refresh_token_encrypted",
      "refresh_token_expires_at",
      "return_policy_id",
      "scopes",
      "status",
      "updated_at",
    ]);
    expect(payload).toMatchObject({
      status: "needs_setup",
      disconnected_at: null,
      scopes: ["scope-a"],
      refresh_token_expires_at: "2027-02-01T00:00:00.000Z",
      ebay_username: "seller_two",
      ebay_user_id: "seller-2",
      refresh_token_encrypted: "v1.new.encrypted",
      fulfillment_policy_id: "f2",
      free_shipping_fulfillment_policy_id: null,
      payment_policy_id: "p2",
      return_policy_id: null,
      merchant_location_key: "loc2",
      merchant_location_name: "Warehouse",
    });
    expect(payload).not.toHaveProperty("user_id");
    expect(payload).not.toHaveProperty("environment");
    expect(payload).not.toHaveProperty("created_at");
    expect(payload).not.toHaveProperty("connected_at");
    expect(payload).not.toHaveProperty("refreshToken");
    expect(JSON.stringify(payload)).not.toContain("attacker");
    expect(JSON.stringify(payload)).not.toContain("plaintext-token");
    expect(typeof payload.updated_at).toBe("string");
  });

  it("does not touch disconnect state when status is omitted", async () => {
    const fake = makeSupabaseFake((call) => ({
      data: makeRow({ ...(call.payload ?? {}) }),
      error: null,
    }));
    await updateEbayConnectionSetup(fake.client, USER_ID, "sandbox", {
      paymentPolicyId: "pay-2",
    });
    const payload = fake.calls[0]!.payload!;
    expect(Object.keys(payload).sort()).toEqual(["payment_policy_id", "updated_at"]);
    expect(payload.payment_policy_id).toBe("pay-2");
  });

  it("returns null when no row matched, throws on errors, and rejects disconnected status", async () => {
    const empty = makeSupabaseFake(() => ({ data: null, error: null }));
    await expect(
      updateEbayConnectionSetup(empty.client, USER_ID, "sandbox", {
        paymentPolicyId: "pay-2",
      }),
    ).resolves.toBeNull();

    const failing = makeSupabaseFake(() => ({
      data: null,
      error: { message: "permission denied" },
    }));
    await expect(
      updateEbayConnectionSetup(failing.client, USER_ID, "sandbox", {
        paymentPolicyId: "pay-2",
      }),
    ).rejects.toThrow("permission denied");

    const rejected = makeSupabaseFake();
    await expect(
      updateEbayConnectionSetup(rejected.client, USER_ID, "sandbox", {
        status: "disconnected" as unknown as "connected",
      }),
    ).rejects.toThrow("disconnectEbayConnection");
    expect(rejected.calls).toHaveLength(0);
  });
});

describe("disconnectEbayConnection", () => {
  it("writes a tombstone that clears secrets/setup fields and keeps display identity", async () => {
    const tombstone = makeRow({
      status: "disconnected",
      refresh_token_encrypted: null,
      refresh_token_expires_at: null,
      scopes: [],
      fulfillment_policy_id: null,
      free_shipping_fulfillment_policy_id: null,
      payment_policy_id: null,
      return_policy_id: null,
      merchant_location_key: null,
      merchant_location_name: null,
      disconnected_at: "2026-12-28T12:00:00.000Z",
      updated_at: "2026-12-28T12:00:00.000Z",
    });
    const fake = makeSupabaseFake((call) => ({
      data: { ...tombstone, ...(call.payload ?? {}) },
      error: null,
    }));
    const record = await disconnectEbayConnection(fake.client, USER_ID, "sandbox");

    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call.table).toBe("ebay_connections");
    expect(call.action).toBe("update");
    expect(call.select).toBe("*");
    expect(call.filters).toEqual([
      ["eq", "user_id", USER_ID],
      ["eq", "environment", "sandbox"],
    ]);
    const payload = call.payload!;
    expect(payload).toMatchObject({
      status: "disconnected",
      refresh_token_encrypted: null,
      refresh_token_expires_at: null,
      scopes: [],
      fulfillment_policy_id: null,
      free_shipping_fulfillment_policy_id: null,
      payment_policy_id: null,
      return_policy_id: null,
      merchant_location_key: null,
      merchant_location_name: null,
    });
    expect(payload).not.toHaveProperty("ebay_user_id");
    expect(payload).not.toHaveProperty("ebay_username");
    expect(typeof payload.disconnected_at).toBe("string");
    expect(payload.disconnected_at).toBe(payload.updated_at);
    expect(record).toMatchObject({
      status: "disconnected",
      ebayUserId: "ebay-seller-1",
      ebayUsername: "seller_one",
      refreshTokenEncrypted: null,
      refreshTokenExpiresAt: null,
      scopes: [],
    });
  });

  it("returns null when no row matched and throws on Supabase errors", async () => {
    const empty = makeSupabaseFake(() => ({ data: null, error: null }));
    await expect(
      disconnectEbayConnection(empty.client, USER_ID, "sandbox"),
    ).resolves.toBeNull();

    const failing = makeSupabaseFake(() => ({
      data: null,
      error: { message: "connection reset" },
    }));
    await expect(
      disconnectEbayConnection(failing.client, USER_ID, "sandbox"),
    ).rejects.toThrow("connection reset");
  });
});

describe("markEbayConnectionReconnectRequired", () => {
  it("marks active rows reconnect_required while retaining the encrypted token", async () => {
    const fake = makeSupabaseFake(() => ({
      data: makeRow({ status: "reconnect_required" }),
      error: null,
    }));
    const record = await markEbayConnectionReconnectRequired(
      fake.client,
      USER_ID,
      "production",
    );

    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call.action).toBe("update");
    expect(call.table).toBe("ebay_connections");
    expect(call.filters).toEqual([
      ["eq", "user_id", USER_ID],
      ["eq", "environment", "production"],
      ["neq", "status", "disconnected"],
    ]);
    expect(Object.keys(call.payload!).sort()).toEqual(["status", "updated_at"]);
    expect(call.payload?.status).toBe("reconnect_required");
    expect(call.payload).not.toHaveProperty("refresh_token_encrypted");
    expect(record).toMatchObject({
      status: "reconnect_required",
      refreshTokenEncrypted: CIPHERTEXT,
    });
  });

  it("returns null for tombstones/no matches and throws on Supabase errors", async () => {
    const empty = makeSupabaseFake(() => ({ data: null, error: null }));
    await expect(
      markEbayConnectionReconnectRequired(empty.client, USER_ID, "sandbox"),
    ).resolves.toBeNull();

    const failing = makeSupabaseFake(() => ({
      data: null,
      error: { message: "timeout" },
    }));
    await expect(
      markEbayConnectionReconnectRequired(failing.client, USER_ID, "sandbox"),
    ).rejects.toThrow("timeout");
  });
});

describe("toEbayConnectionSummary", () => {
  it("never exposes refresh token ciphertext or internal user ids", () => {
    const record: EbayConnectionRecord = {
      userId: USER_ID,
      environment: "sandbox",
      status: "connected",
      ebayUserId: "ebay-seller-1",
      ebayUsername: "seller_one",
      refreshTokenEncrypted: CIPHERTEXT,
      refreshTokenExpiresAt: "2027-01-01T00:00:00.000Z",
      scopes: ["scope-a"],
      fulfillmentPolicyId: "fulfill-1",
      freeShippingFulfillmentPolicyId: "fulfill-free-1",
      paymentPolicyId: "payment-1",
      returnPolicyId: "return-1",
      merchantLocationKey: "loc-key-1",
      merchantLocationName: "Main shelf",
      connectedAt: "2026-12-28T00:00:00.000Z",
      disconnectedAt: null,
      createdAt: "2026-12-28T00:00:00.000Z",
      updatedAt: "2026-12-28T00:00:00.000Z",
    };
    const summary = toEbayConnectionSummary(record);
    expect(summary).toEqual({
      environment: "sandbox",
      status: "connected",
      ebayUserId: "ebay-seller-1",
      ebayUsername: "seller_one",
      scopes: ["scope-a"],
      fulfillmentPolicyId: "fulfill-1",
      freeShippingFulfillmentPolicyId: "fulfill-free-1",
      paymentPolicyId: "payment-1",
      returnPolicyId: "return-1",
      merchantLocationKey: "loc-key-1",
      merchantLocationName: "Main shelf",
      refreshTokenExpiresAt: "2027-01-01T00:00:00.000Z",
      connectedAt: "2026-12-28T00:00:00.000Z",
      disconnectedAt: null,
      createdAt: "2026-12-28T00:00:00.000Z",
      updatedAt: "2026-12-28T00:00:00.000Z",
    });
    expect(summary).not.toHaveProperty("refreshTokenEncrypted");
    expect(summary).not.toHaveProperty("refreshToken");
    expect(summary).not.toHaveProperty("userId");
    expect(JSON.stringify(summary)).not.toContain(CIPHERTEXT);
    expect(JSON.stringify(summary)).not.toContain(USER_ID);
  });
});
