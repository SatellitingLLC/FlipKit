import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isEbayConnectionEnvironment,
  isEbayConnectionStatus,
  type EbayConnectionEnvironment,
  type EbayConnectionStatus,
  type EbayConnectionSummary,
} from "@/features/ebay/connection-types";
import {
  EBAY_NOT_CONNECTED_SETTINGS_MESSAGE,
  EBAY_RECONNECT_REQUIRED_SETTINGS_MESSAGE,
  EbayAccountAlreadyLinkedError,
  EbayNotConnectedError,
  EbayReconnectRequiredError,
} from "@/lib/errors";
import { decryptEbayRefreshToken } from "./connection-crypto";

/** Server-only connection record including the encrypted refresh token. */
export type EbayConnectionRecord = {
  userId: string;
  environment: EbayConnectionEnvironment;
  status: EbayConnectionStatus;
  ebayUserId: string | null;
  ebayUsername: string | null;
  refreshTokenEncrypted: string | null;
  refreshTokenExpiresAt: string | null;
  scopes: string[];
  fulfillmentPolicyId: string | null;
  freeShippingFulfillmentPolicyId: string | null;
  paymentPolicyId: string | null;
  returnPolicyId: string | null;
  merchantLocationKey: string | null;
  merchantLocationName: string | null;
  connectedAt: string | null;
  disconnectedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type UpsertConnectedEbayConnectionInput = {
  userId: string;
  environment: EbayConnectionEnvironment;
  /** Defaults to `connected`; `disconnected` is not accepted here. */
  status?: Exclude<EbayConnectionStatus, "disconnected">;
  ebayUserId: string;
  ebayUsername?: string | null;
  refreshTokenEncrypted: string;
  refreshTokenExpiresAt?: string | null;
  scopes?: readonly string[];
  fulfillmentPolicyId?: string | null;
  freeShippingFulfillmentPolicyId?: string | null;
  paymentPolicyId?: string | null;
  returnPolicyId?: string | null;
  merchantLocationKey?: string | null;
  merchantLocationName?: string | null;
};

export type EbayConnectionSetupUpdate = {
  /** Only non-disconnected statuses are valid; disconnect has its own helper. */
  status?: Exclude<EbayConnectionStatus, "disconnected">;
  scopes?: readonly string[];
  refreshTokenExpiresAt?: string | null;
  ebayUsername?: string | null;
  ebayUserId?: string;
  refreshTokenEncrypted?: string;
  fulfillmentPolicyId?: string | null;
  freeShippingFulfillmentPolicyId?: string | null;
  paymentPolicyId?: string | null;
  returnPolicyId?: string | null;
  merchantLocationKey?: string | null;
  merchantLocationName?: string | null;
};

type SupabaseErrorLike = { message?: unknown; code?: unknown } | null;

function throwSupabaseError(error: SupabaseErrorLike, fallback: string): void {
  if (!error) return;
  const message =
    typeof error.message === "string" && error.message.length > 0
      ? error.message
      : fallback;
  throw new Error(message);
}

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} is required.`);
  }
  return value.trim();
}

function validateEnvironment(environment: unknown): EbayConnectionEnvironment {
  if (!isEbayConnectionEnvironment(environment)) {
    throw new Error("Invalid eBay connection environment.");
  }
  return environment;
}

function normalizeNullableText(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new Error(`Invalid ${field}.`);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeTimestamp(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Invalid ${field}.`);
  }
  const trimmed = value.trim();
  if (Number.isNaN(Date.parse(trimmed))) {
    throw new Error(`Invalid ${field}.`);
  }
  return trimmed;
}

function normalizeScopes(scopes: unknown): string[] {
  if (scopes === undefined || scopes === null) return [];
  if (!Array.isArray(scopes)) {
    throw new Error("Invalid eBay scopes.");
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const scope of scopes) {
    if (typeof scope !== "string") {
      throw new Error("Invalid eBay scopes.");
    }
    const trimmed = scope.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      normalized.push(trimmed);
    }
  }
  return normalized;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

function requiredTimestamp(value: unknown, field: string): string {
  if (typeof value === "string" && value.length > 0) return value;
  if (value instanceof Date) return value.toISOString();
  throw new Error(`Stored eBay connection is missing ${field}.`);
}

function mapEbayConnectionRow(row: unknown): EbayConnectionRecord {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new Error("Stored eBay connection row is invalid.");
  }
  const record = row as Record<string, unknown>;
  if (typeof record.user_id !== "string" || record.user_id.length === 0) {
    throw new Error("Stored eBay connection is missing its user id.");
  }
  if (!isEbayConnectionEnvironment(record.environment)) {
    throw new Error("Stored eBay connection has an invalid environment.");
  }
  if (!isEbayConnectionStatus(record.status)) {
    throw new Error("Stored eBay connection has an invalid status.");
  }
  return {
    userId: record.user_id,
    environment: record.environment,
    status: record.status,
    ebayUserId: nullableString(record.ebay_user_id),
    ebayUsername: nullableString(record.ebay_username),
    refreshTokenEncrypted: nullableString(record.refresh_token_encrypted),
    refreshTokenExpiresAt: nullableString(record.refresh_token_expires_at),
    scopes: stringArray(record.scopes),
    fulfillmentPolicyId: nullableString(record.fulfillment_policy_id),
    freeShippingFulfillmentPolicyId: nullableString(
      record.free_shipping_fulfillment_policy_id,
    ),
    paymentPolicyId: nullableString(record.payment_policy_id),
    returnPolicyId: nullableString(record.return_policy_id),
    merchantLocationKey: nullableString(record.merchant_location_key),
    merchantLocationName: nullableString(record.merchant_location_name),
    connectedAt: nullableString(record.connected_at),
    disconnectedAt: nullableString(record.disconnected_at),
    createdAt: requiredTimestamp(record.created_at, "created_at"),
    updatedAt: requiredTimestamp(record.updated_at, "updated_at"),
  };
}

type ConnectionColumnMapping = {
  field: keyof UpsertConnectedEbayConnectionInput & keyof EbayConnectionSetupUpdate;
  column: string;
  normalize: (value: unknown, field: string) => unknown;
};

const CONNECTION_COLUMNS: readonly ConnectionColumnMapping[] = [
  { field: "ebayUserId", column: "ebay_user_id", normalize: requireNonEmpty },
  { field: "ebayUsername", column: "ebay_username", normalize: normalizeNullableText },
  {
    field: "refreshTokenEncrypted",
    column: "refresh_token_encrypted",
    normalize: requireNonEmpty,
  },
  {
    field: "refreshTokenExpiresAt",
    column: "refresh_token_expires_at",
    normalize: normalizeTimestamp,
  },
  { field: "scopes", column: "scopes", normalize: normalizeScopes },
  {
    field: "fulfillmentPolicyId",
    column: "fulfillment_policy_id",
    normalize: normalizeNullableText,
  },
  {
    field: "freeShippingFulfillmentPolicyId",
    column: "free_shipping_fulfillment_policy_id",
    normalize: normalizeNullableText,
  },
  {
    field: "paymentPolicyId",
    column: "payment_policy_id",
    normalize: normalizeNullableText,
  },
  {
    field: "returnPolicyId",
    column: "return_policy_id",
    normalize: normalizeNullableText,
  },
  {
    field: "merchantLocationKey",
    column: "merchant_location_key",
    normalize: normalizeNullableText,
  },
  {
    field: "merchantLocationName",
    column: "merchant_location_name",
    normalize: normalizeNullableText,
  },
];

function hasDefinedKey(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined;
}

function mapConnectionColumns(
  source: Record<string, unknown>,
  onlyDefined: boolean,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const { field, column, normalize } of CONNECTION_COLUMNS) {
    if (onlyDefined && !hasDefinedKey(source, field)) continue;
    payload[column] = normalize(source[field], field);
  }
  return payload;
}

/** Loads one user's connection for an environment, including encrypted internals. */
export async function getEbayConnection(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
): Promise<EbayConnectionRecord | null> {
  const safeUserId = requireNonEmpty(userId, "userId");
  const safeEnvironment = validateEnvironment(environment);
  const { data, error } = await supabase
    .from("ebay_connections")
    .select("*")
    .eq("user_id", safeUserId)
    .eq("environment", safeEnvironment)
    .maybeSingle();
  throwSupabaseError(error, "Could not load the eBay connection.");
  return data ? mapEbayConnectionRow(data) : null;
}

/**
 * Inserts or updates the user's active connection for the environment after
 * OAuth completes. A Postgres unique violation (23505) means another active
 * FlipKit user already linked the same eBay seller in that environment.
 */
export async function upsertConnectedEbayConnection(
  supabase: SupabaseClient,
  input: UpsertConnectedEbayConnectionInput,
): Promise<EbayConnectionRecord> {
  const userId = requireNonEmpty(input.userId, "userId");
  const environment = validateEnvironment(input.environment);
  const rawStatus: unknown = input.status ?? "connected";
  if (rawStatus === "disconnected" || !isEbayConnectionStatus(rawStatus)) {
    throw new Error("Invalid eBay connection status.");
  }
  const now = new Date().toISOString();
  const payload = {
    user_id: userId,
    environment,
    status: rawStatus,
    ...mapConnectionColumns(input as unknown as Record<string, unknown>, false),
    connected_at: now,
    disconnected_at: null,
    updated_at: now,
  };
  const { data, error } = await supabase
    .from("ebay_connections")
    .upsert(payload, { onConflict: "user_id,environment" })
    .select("*")
    .single();
  if (error) {
    if (error.code === "23505") {
      throw new EbayAccountAlreadyLinkedError();
    }
    throwSupabaseError(error, "Could not save the eBay connection.");
  }
  if (!data) throw new Error("Could not save the eBay connection.");
  return mapEbayConnectionRow(data);
}

/**
 * Updates whitelisted connection/setup columns. Unknown properties are ignored
 * so callers can pass route payloads safely; identity columns are never changed.
 */
export async function updateEbayConnectionSetup(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
  patch: EbayConnectionSetupUpdate,
): Promise<EbayConnectionRecord | null> {
  const safeUserId = requireNonEmpty(userId, "userId");
  const safeEnvironment = validateEnvironment(environment);
  const source =
    patch && typeof patch === "object" ? (patch as Record<string, unknown>) : {};
  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (hasDefinedKey(source, "status")) {
    const status = source.status;
    if (status === "disconnected") {
      throw new Error("Use disconnectEbayConnection to disconnect an eBay connection.");
    }
    if (!isEbayConnectionStatus(status)) {
      throw new Error("Invalid eBay connection status.");
    }
    payload.status = status;
    payload.disconnected_at = null;
  }
  Object.assign(payload, mapConnectionColumns(source, true));

  const { data, error } = await supabase
    .from("ebay_connections")
    .update(payload)
    .eq("user_id", safeUserId)
    .eq("environment", safeEnvironment)
    .select("*")
    .maybeSingle();
  throwSupabaseError(error, "Could not update the eBay connection.");
  return data ? mapEbayConnectionRow(data) : null;
}

/**
 * Replaces the connection with a display-only tombstone. The row is kept so
 * legacy configuration fallback semantics remain explicit and auditable.
 */
export async function disconnectEbayConnection(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
): Promise<EbayConnectionRecord | null> {
  const safeUserId = requireNonEmpty(userId, "userId");
  const safeEnvironment = validateEnvironment(environment);
  const now = new Date().toISOString();
  const payload = {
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
    disconnected_at: now,
    updated_at: now,
  };
  const { data, error } = await supabase
    .from("ebay_connections")
    .update(payload)
    .eq("user_id", safeUserId)
    .eq("environment", safeEnvironment)
    .select("*")
    .maybeSingle();
  throwSupabaseError(error, "Could not disconnect the eBay connection.");
  return data ? mapEbayConnectionRow(data) : null;
}

/**
 * Flags an active connection for reauthorization while keeping the encrypted
 * token and metadata in place for server-side diagnostics/status handling.
 * Disconnected tombstones are left untouched because they have no token.
 */
export async function markEbayConnectionReconnectRequired(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
): Promise<EbayConnectionRecord | null> {
  const safeUserId = requireNonEmpty(userId, "userId");
  const safeEnvironment = validateEnvironment(environment);
  const { data, error } = await supabase
    .from("ebay_connections")
    .update({
      status: "reconnect_required",
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", safeUserId)
    .eq("environment", safeEnvironment)
    .neq("status", "disconnected")
    .select("*")
    .maybeSingle();
  throwSupabaseError(error, "Could not update the eBay connection.");
  return data ? mapEbayConnectionRow(data) : null;
}

export async function markEbayConnectionReconnectRequiredBestEffort(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
): Promise<void> {
  await markEbayConnectionReconnectRequired(supabase, userId, environment).catch(
    () => null,
  );
}

/**
 * Loads the decrypted refresh token for an active connection, mapping
 * disconnected, missing, or undecryptable tokens to actionable 4xx errors.
 */
export async function resolveEbayConnectionRefreshToken(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
  connection: EbayConnectionRecord,
  clientSecret: string,
): Promise<string> {
  if (connection.status === "disconnected") {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  if (connection.status === "reconnect_required") {
    throw new EbayReconnectRequiredError(EBAY_RECONNECT_REQUIRED_SETTINGS_MESSAGE);
  }
  if (!connection.refreshTokenEncrypted) {
    await markEbayConnectionReconnectRequiredBestEffort(supabase, userId, environment);
    throw new EbayReconnectRequiredError(EBAY_RECONNECT_REQUIRED_SETTINGS_MESSAGE);
  }
  try {
    return decryptEbayRefreshToken(connection.refreshTokenEncrypted, {
      userId,
      environment,
      clientSecret,
    });
  } catch {
    await markEbayConnectionReconnectRequiredBestEffort(supabase, userId, environment);
    throw new EbayReconnectRequiredError(EBAY_RECONNECT_REQUIRED_SETTINGS_MESSAGE);
  }
}

/** Projects a server record into the client-safe summary (no token or ciphertext). */
export function toEbayConnectionSummary(
  record: EbayConnectionRecord,
): EbayConnectionSummary {
  return {
    environment: record.environment,
    status: record.status,
    ebayUserId: record.ebayUserId,
    ebayUsername: record.ebayUsername,
    scopes: [...record.scopes],
    fulfillmentPolicyId: record.fulfillmentPolicyId,
    freeShippingFulfillmentPolicyId: record.freeShippingFulfillmentPolicyId,
    paymentPolicyId: record.paymentPolicyId,
    returnPolicyId: record.returnPolicyId,
    merchantLocationKey: record.merchantLocationKey,
    merchantLocationName: record.merchantLocationName,
    refreshTokenExpiresAt: record.refreshTokenExpiresAt,
    connectedAt: record.connectedAt,
    disconnectedAt: record.disconnectedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
