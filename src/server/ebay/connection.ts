import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { missingEbayAppEnvVars, type EbayAppConfig } from "@/lib/config/server";
import {
  isEbayConnectionEnvironment,
  isEbayConnectionStatus,
  type EbayConnectionDiscoveryResult,
  type EbayConnectionEnvironment,
  type EbayConnectionMissingField,
  type EbayConnectionSetupPatch,
  type EbayConnectionStatus,
  type EbayConnectionSummary,
  type EbayLocationOption,
  type EbayPolicyOption,
} from "@/features/ebay/connection-types";
import {
  AppError,
  EBAY_NOT_CONNECTED_SETTINGS_MESSAGE,
  EBAY_RECONNECT_REQUIRED_SETTINGS_MESSAGE,
  EbayAccountAlreadyLinkedError,
  EbayNotConnectedError,
  EbayReconnectRequiredError,
  ProviderNotConfiguredError,
  ProviderRequestError,
  ValidationError,
} from "@/lib/errors";
import {
  ebayApiError,
  ebayFetchWithToken,
  getEbayUserAccessToken,
  type EbayApiTarget,
  type EbayServerConfig,
} from "./client";
import { exchangeEbayAuthorizationCode } from "./oauth";
import { getEbayUserIdentity } from "./trading-client";

// ---------------------------------------------------------------------------
// Refresh-token encryption and OAuth state signing
// ---------------------------------------------------------------------------

const ENCRYPTION_VERSION = "v1";
const OAUTH_STATE_VERSION = 1;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MAX_OAUTH_STATE_TTL_SECONDS = 3600;
const MAX_OAUTH_STATE_CLOCK_SKEW_SECONDS = 60;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const KEY_DERIVATION_SALT = Buffer.from("flipkit-ebay-connection-keys-v1", "utf8");
const KEY_INFO = {
  "refresh-token": "flipkit:ebay:refresh-token:aes-256-gcm:v1:",
  "oauth-state": "flipkit:ebay:oauth-state:hmac-sha256:v1:",
} as const;

class EbayConnectionCryptoError extends Error {
  constructor(message = "Could not process the eBay seller connection.") {
    super(message);
    this.name = "EbayConnectionCryptoError";
  }
}

type EbayConnectionCryptoContext = {
  userId: string;
  environment: EbayConnectionEnvironment;
  clientSecret: string;
};

type EbayOAuthStatePayload = {
  v: 1;
  state: string;
  userId: string;
  environment: EbayConnectionEnvironment;
  returnTo: string;
  iat: number;
  exp: number;
};

type SignEbayOAuthStateInput = EbayConnectionCryptoContext & {
  state: string;
  returnTo: string;
  nowMs?: number;
  ttlSeconds?: number;
};

type VerifyEbayOAuthStateInput = {
  clientSecret: string;
  environment: EbayConnectionEnvironment;
  userId: string;
  nowMs?: number;
  clockSkewSeconds?: number;
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function requireCryptoContext(context: EbayConnectionCryptoContext): void {
  if (!isNonEmptyString(context.userId)) {
    throw new EbayConnectionCryptoError("An eBay connection user is required.");
  }
  if (!isEbayConnectionEnvironment(context.environment)) {
    throw new EbayConnectionCryptoError("Unsupported eBay environment.");
  }
  if (!isNonEmptyString(context.clientSecret)) {
    throw new EbayConnectionCryptoError("eBay client secret is required.");
  }
}

function deriveKey(
  clientSecret: string,
  environment: EbayConnectionEnvironment,
  purpose: keyof typeof KEY_INFO,
): Buffer {
  if (!isNonEmptyString(clientSecret)) {
    throw new EbayConnectionCryptoError("eBay client secret is required.");
  }
  if (!isEbayConnectionEnvironment(environment)) {
    throw new EbayConnectionCryptoError("Unsupported eBay environment.");
  }
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(clientSecret, "utf8"),
      KEY_DERIVATION_SALT,
      Buffer.from(`${KEY_INFO[purpose]}${environment}`, "utf8"),
      32,
    ),
  );
}

function refreshTokenAad(userId: string, environment: EbayConnectionEnvironment): Buffer {
  return Buffer.from(`${ENCRYPTION_VERSION}\u0000${environment}\u0000${userId}`, "utf8");
}

function decodeBase64UrlPart(value: string): Buffer | null {
  if (!BASE64URL_PATTERN.test(value)) return null;
  const decoded = Buffer.from(value, "base64url");
  return decoded.length > 0 && decoded.toString("base64url") === value ? decoded : null;
}

/** Encrypts an eBay refresh token as `v1.<iv>.<tag>.<ciphertext>` with AES-256-GCM. */
export function encryptEbayRefreshToken(
  token: string,
  context: EbayConnectionCryptoContext,
): string {
  requireCryptoContext(context);
  if (!isNonEmptyString(token)) {
    throw new EbayConnectionCryptoError("eBay refresh token is required.");
  }
  if (Buffer.byteLength(token, "utf8") > 4096) {
    throw new EbayConnectionCryptoError("eBay refresh token is too large.");
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(
    "aes-256-gcm",
    deriveKey(context.clientSecret, context.environment, "refresh-token"),
    iv,
    { authTagLength: AUTH_TAG_BYTES },
  );
  cipher.setAAD(refreshTokenAad(context.userId, context.environment));
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [
    ENCRYPTION_VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptEbayRefreshToken(
  encrypted: string,
  context: EbayConnectionCryptoContext,
): string {
  try {
    requireCryptoContext(context);
    if (typeof encrypted !== "string" || !encrypted || encrypted.length > 8192) {
      throw new Error();
    }
    const parts = encrypted.split(".");
    if (parts.length !== 4) throw new Error();
    const [version, ivPart, tagPart, ciphertextPart] = parts;
    if (version !== ENCRYPTION_VERSION || !ivPart || !tagPart || !ciphertextPart) {
      throw new Error();
    }
    const iv = decodeBase64UrlPart(ivPart);
    const authTag = decodeBase64UrlPart(tagPart);
    const ciphertext = decodeBase64UrlPart(ciphertextPart);
    if (
      !iv ||
      iv.length !== IV_BYTES ||
      !authTag ||
      authTag.length !== AUTH_TAG_BYTES ||
      !ciphertext
    ) {
      throw new Error();
    }
    const decipher = createDecipheriv(
      "aes-256-gcm",
      deriveKey(context.clientSecret, context.environment, "refresh-token"),
      iv,
      { authTagLength: AUTH_TAG_BYTES },
    );
    decipher.setAAD(refreshTokenAad(context.userId, context.environment));
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    if (!plaintext) throw new Error();
    return plaintext;
  } catch {
    throw new EbayConnectionCryptoError("Could not decrypt the eBay refresh token.");
  }
}

function isSafeReturnTo(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 512 &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

function stateNowSeconds(nowMs: number | undefined): number {
  const value = nowMs ?? Date.now();
  if (!Number.isFinite(value) || value < 0) {
    throw new EbayConnectionCryptoError("Invalid OAuth state timestamp.");
  }
  return Math.floor(value / 1000);
}

/** Signs a compact, expiring OAuth state token bound to the user and environment. */
export function signEbayOAuthState(input: SignEbayOAuthStateInput): string {
  requireCryptoContext(input);
  if (!isNonEmptyString(input.state) || input.state.length > 512) {
    throw new EbayConnectionCryptoError("Invalid OAuth state value.");
  }
  if (input.userId.length > 128) {
    throw new EbayConnectionCryptoError("Invalid OAuth state user.");
  }
  if (!isSafeReturnTo(input.returnTo)) {
    throw new EbayConnectionCryptoError("Invalid OAuth state return path.");
  }
  const ttlSeconds = input.ttlSeconds ?? 600;
  if (
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < 1 ||
    ttlSeconds > MAX_OAUTH_STATE_TTL_SECONDS
  ) {
    throw new EbayConnectionCryptoError("Invalid OAuth state lifetime.");
  }
  const iat = stateNowSeconds(input.nowMs);
  const payload: EbayOAuthStatePayload = {
    v: OAUTH_STATE_VERSION,
    state: input.state,
    userId: input.userId,
    environment: input.environment,
    returnTo: input.returnTo,
    iat,
    exp: iat + ttlSeconds,
  };
  const payloadPart = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac(
    "sha256",
    deriveKey(input.clientSecret, input.environment, "oauth-state"),
  )
    .update(payloadPart)
    .digest("base64url");
  return `${payloadPart}.${signature}`;
}

function parseOAuthStatePayload(value: unknown): EbayOAuthStatePayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const valid =
    record.v === OAUTH_STATE_VERSION &&
    isNonEmptyString(record.state) &&
    record.state.length <= 512 &&
    isNonEmptyString(record.userId) &&
    record.userId.length <= 128 &&
    isEbayConnectionEnvironment(record.environment) &&
    isSafeReturnTo(record.returnTo) &&
    typeof record.iat === "number" &&
    Number.isInteger(record.iat) &&
    record.iat >= 0 &&
    typeof record.exp === "number" &&
    Number.isInteger(record.exp) &&
    record.exp > record.iat &&
    record.exp - record.iat <= MAX_OAUTH_STATE_TTL_SECONDS;
  if (!valid) return null;
  return {
    v: OAUTH_STATE_VERSION,
    state: record.state as string,
    userId: record.userId as string,
    environment: record.environment as EbayConnectionEnvironment,
    returnTo: record.returnTo as string,
    iat: record.iat as number,
    exp: record.exp as number,
  };
}

/** Verifies signature, version, expiry, and binding; returns null for invalid state. */
export function verifyEbayOAuthState(
  token: string,
  input: VerifyEbayOAuthStateInput,
): EbayOAuthStatePayload | null {
  try {
    if (
      typeof token !== "string" ||
      !token ||
      token.length > 4096 ||
      !isNonEmptyString(input.clientSecret) ||
      !isEbayConnectionEnvironment(input.environment) ||
      !isNonEmptyString(input.userId)
    ) {
      return null;
    }
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payloadPart, signaturePart] = parts;
    if (!payloadPart || !signaturePart) return null;
    const providedSignature = decodeBase64UrlPart(signaturePart);
    if (!providedSignature || providedSignature.length !== 32) return null;
    const expectedSignature = createHmac(
      "sha256",
      deriveKey(input.clientSecret, input.environment, "oauth-state"),
    )
      .update(payloadPart)
      .digest();
    if (!timingSafeEqual(providedSignature, expectedSignature)) return null;
    const payloadBytes = decodeBase64UrlPart(payloadPart);
    if (!payloadBytes) return null;
    const payload = parseOAuthStatePayload(JSON.parse(payloadBytes.toString("utf8")));
    if (
      !payload ||
      payload.environment !== input.environment ||
      payload.userId !== input.userId
    ) {
      return null;
    }
    const rawSkew = input.clockSkewSeconds ?? 0;
    if (!Number.isFinite(rawSkew) || rawSkew < 0) return null;
    const now = stateNowSeconds(input.nowMs);
    const skew = Math.min(Math.floor(rawSkew), MAX_OAUTH_STATE_CLOCK_SKEW_SECONDS);
    if (now >= payload.exp + skew || now + skew < payload.iat) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Connection persistence
// ---------------------------------------------------------------------------

type EbayConnectionRecord = EbayConnectionSummary & {
  userId: string;
  refreshTokenEncrypted: string | null;
};

const SELECTION_FIELDS = [
  {
    field: "fulfillmentPolicyId",
    column: "fulfillment_policy_id",
    label: "Fulfillment policy selection",
    maxLength: 128,
  },
  {
    field: "freeShippingFulfillmentPolicyId",
    column: "free_shipping_fulfillment_policy_id",
    label: "Free shipping policy selection",
    maxLength: 128,
  },
  {
    field: "paymentPolicyId",
    column: "payment_policy_id",
    label: "Payment policy selection",
    maxLength: 128,
  },
  {
    field: "returnPolicyId",
    column: "return_policy_id",
    label: "Return policy selection",
    maxLength: 128,
  },
  {
    field: "merchantLocationKey",
    column: "merchant_location_key",
    label: "Merchant location selection",
    maxLength: 128,
  },
  {
    field: "merchantLocationName",
    column: "merchant_location_name",
    label: "Merchant location name",
    maxLength: 256,
  },
] as const;

type SelectionField = (typeof SELECTION_FIELDS)[number]["field"];
type SelectionState = Record<SelectionField, string | null>;

function nullableText(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function optionalStringField(
  value: unknown,
  label: string,
  maxLength: number,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new ValidationError(`${label} is invalid.`);
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > maxLength) throw new ValidationError(`${label} is too long.`);
  return trimmed;
}

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} is required.`);
  }
  return value.trim();
}

function requireEnvironment(value: unknown): EbayConnectionEnvironment {
  if (!isEbayConnectionEnvironment(value)) {
    throw new Error("Invalid eBay connection environment.");
  }
  return value;
}

function mapConnectionRow(row: unknown): EbayConnectionRecord {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new Error("Stored eBay connection row is invalid.");
  }
  const record = row as Record<string, unknown>;
  const userId = typeof record.user_id === "string" ? record.user_id.trim() : "";
  if (!userId) throw new Error("Stored eBay connection is missing its user id.");
  if (!isEbayConnectionEnvironment(record.environment)) {
    throw new Error("Stored eBay connection has an invalid environment.");
  }
  if (!isEbayConnectionStatus(record.status)) {
    throw new Error("Stored eBay connection has an invalid status.");
  }
  return {
    userId,
    environment: record.environment,
    status: record.status,
    ebayUserId: nullableText(record.ebay_user_id),
    ebayUsername: nullableText(record.ebay_username),
    refreshTokenEncrypted: nullableText(record.refresh_token_encrypted),
    fulfillmentPolicyId: nullableText(record.fulfillment_policy_id),
    freeShippingFulfillmentPolicyId: nullableText(
      record.free_shipping_fulfillment_policy_id,
    ),
    paymentPolicyId: nullableText(record.payment_policy_id),
    returnPolicyId: nullableText(record.return_policy_id),
    merchantLocationKey: nullableText(record.merchant_location_key),
    merchantLocationName: nullableText(record.merchant_location_name),
    connectedAt: nullableText(record.connected_at),
    updatedAt: nullableText(record.updated_at) ?? new Date().toISOString(),
  };
}

async function loadConnectionRecord(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
): Promise<EbayConnectionRecord | null> {
  const { data, error } = await supabase
    .from("ebay_connections")
    .select("*")
    .eq("user_id", requireNonEmpty(userId, "userId"))
    .eq("environment", requireEnvironment(environment))
    .maybeSingle();
  if (error) throw new Error(error.message || "Could not load the eBay connection.");
  return data ? mapConnectionRow(data) : null;
}

/** Projects a server record into the client-safe summary. */
function toEbayConnectionSummary(
  record: EbayConnectionRecord | EbayConnectionSummary,
): EbayConnectionSummary {
  return {
    environment: record.environment,
    status: record.status,
    ebayUserId: record.ebayUserId,
    ebayUsername: record.ebayUsername,
    fulfillmentPolicyId: record.fulfillmentPolicyId,
    freeShippingFulfillmentPolicyId: record.freeShippingFulfillmentPolicyId,
    paymentPolicyId: record.paymentPolicyId,
    returnPolicyId: record.returnPolicyId,
    merchantLocationKey: record.merchantLocationKey,
    merchantLocationName: record.merchantLocationName,
    connectedAt: record.connectedAt,
    updatedAt: record.updatedAt,
  };
}

/** Loads the user's client-safe connection summary for one environment. */
export async function getEbayConnection(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
): Promise<EbayConnectionSummary | null> {
  const record = await loadConnectionRecord(supabase, userId, environment);
  return record ? toEbayConnectionSummary(record) : null;
}

async function upsertConnection(
  supabase: SupabaseClient,
  input: {
    userId: string;
    environment: EbayConnectionEnvironment;
    ebayUserId: string;
    ebayUsername: string | null;
    refreshTokenEncrypted: string;
  },
): Promise<EbayConnectionRecord> {
  const now = new Date().toISOString();
  const payload = {
    user_id: requireNonEmpty(input.userId, "userId"),
    environment: requireEnvironment(input.environment),
    status: "needs_setup",
    ebay_user_id: requireNonEmpty(input.ebayUserId, "ebayUserId"),
    ebay_username: input.ebayUsername?.trim() || null,
    refresh_token_encrypted: requireNonEmpty(
      input.refreshTokenEncrypted,
      "refreshTokenEncrypted",
    ),
    fulfillment_policy_id: null,
    free_shipping_fulfillment_policy_id: null,
    payment_policy_id: null,
    return_policy_id: null,
    merchant_location_key: null,
    merchant_location_name: null,
    connected_at: now,
    disconnected_at: null,
    updated_at: now,
  };
  const { data, error } = await supabase
    .from("ebay_connections")
    .upsert(payload, { onConflict: "user_id,environment" })
    .select("*")
    .single();
  if (error?.code === "23505") throw new EbayAccountAlreadyLinkedError();
  if (error) throw new Error(error.message || "Could not save the eBay connection.");
  if (!data) throw new Error("Could not save the eBay connection.");
  return mapConnectionRow(data);
}

async function updateConnectionRow(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
  patch: { status?: EbayConnectionStatus } & Partial<SelectionState>,
): Promise<EbayConnectionRecord | null> {
  if (patch.status === "disconnected") {
    throw new Error("Use disconnectEbayConnection to disconnect an eBay connection.");
  }
  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.status) payload.status = patch.status;
  for (const { field, column } of SELECTION_FIELDS) {
    if (patch[field] !== undefined) payload[column] = patch[field];
  }
  const { data, error } = await supabase
    .from("ebay_connections")
    .update(payload)
    .eq("user_id", requireNonEmpty(userId, "userId"))
    .eq("environment", requireEnvironment(environment))
    .select("*")
    .maybeSingle();
  if (error) throw new Error(error.message || "Could not update the eBay connection.");
  return data ? mapConnectionRow(data) : null;
}

/** Replaces the connection with a token-less tombstone while keeping display identity. */
export async function disconnectEbayConnection(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
): Promise<EbayConnectionSummary | null> {
  const now = new Date().toISOString();
  const clearedSelections = Object.fromEntries(
    SELECTION_FIELDS.map(({ column }) => [column, null]),
  );
  const { data, error } = await supabase
    .from("ebay_connections")
    .update({
      status: "disconnected",
      refresh_token_encrypted: null,
      ...clearedSelections,
      disconnected_at: now,
      updated_at: now,
    })
    .eq("user_id", requireNonEmpty(userId, "userId"))
    .eq("environment", requireEnvironment(environment))
    .select("*")
    .maybeSingle();
  if (error) {
    throw new Error(error.message || "Could not disconnect the eBay connection.");
  }
  return data ? toEbayConnectionSummary(mapConnectionRow(data)) : null;
}

/** Best-effort persistence of revoked/expired seller grants; failures are ignored. */
async function markEbayReconnectRequiredBestEffort(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
): Promise<void> {
  try {
    const { error } = await supabase
      .from("ebay_connections")
      .update({
        status: "reconnect_required",
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId)
      .eq("environment", environment)
      .neq("status", "disconnected")
      .select("user_id")
      .maybeSingle();
    if (error) throw new Error(error.message);
  } catch {
    // Best effort: the caller already reports the reconnect requirement.
  }
}

// ---------------------------------------------------------------------------
// Seller config resolution
// ---------------------------------------------------------------------------

function requireAppEnvironment(appConfig: EbayAppConfig): void {
  if (!appConfig.environmentConfigured) {
    throw new ProviderNotConfiguredError(
      `eBay seller connection is not configured. ${appConfig.environmentIssue ?? "EBAY_API_ENV is required and must be sandbox or production."}`,
    );
  }
}

function requireSellerClientSecret(appConfig: EbayAppConfig): {
  clientId: string;
  clientSecret: string;
} {
  requireAppEnvironment(appConfig);
  if (!appConfig.clientId || !appConfig.clientSecret) {
    const missing = missingEbayAppEnvVars(appConfig);
    throw new ProviderNotConfiguredError(
      `eBay seller connection is not configured for the ${appConfig.environment} environment. Add the missing server settings: ${missing.join(", ")}.`,
    );
  }
  return { clientId: appConfig.clientId, clientSecret: appConfig.clientSecret };
}

function buildServerConfig(
  appConfig: EbayAppConfig,
  credentials: { clientId: string; clientSecret: string },
  connection: EbayConnectionRecord,
  refreshToken: string,
): EbayServerConfig {
  return {
    environment: appConfig.environment,
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
    refreshToken,
    fulfillmentPolicyId: connection.fulfillmentPolicyId,
    freeShippingFulfillmentPolicyId: connection.freeShippingFulfillmentPolicyId,
    paymentPolicyId: connection.paymentPolicyId,
    returnPolicyId: connection.returnPolicyId,
    merchantLocationKey: connection.merchantLocationKey,
    marketplaceId: appConfig.marketplaceId,
    tradingCompatibilityLevel: appConfig.tradingCompatibilityLevel,
  };
}

async function resolveRefreshToken(
  supabase: SupabaseClient,
  userId: string,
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
    await markEbayReconnectRequiredBestEffort(supabase, userId, connection.environment);
    throw new EbayReconnectRequiredError(EBAY_RECONNECT_REQUIRED_SETTINGS_MESSAGE);
  }
  try {
    return decryptEbayRefreshToken(connection.refreshTokenEncrypted, {
      userId,
      environment: connection.environment,
      clientSecret,
    });
  } catch {
    await markEbayReconnectRequiredBestEffort(supabase, userId, connection.environment);
    throw new EbayReconnectRequiredError(EBAY_RECONNECT_REQUIRED_SETTINGS_MESSAGE);
  }
}

/** Resolves runtime seller credentials/config for one connected user. */
export async function resolveEbayConnectionServerConfig(
  supabase: SupabaseClient,
  userId: string,
  appConfig: EbayAppConfig,
): Promise<EbayServerConfig> {
  const credentials = requireSellerClientSecret(appConfig);
  const safeUserId = requireNonEmpty(userId, "userId");
  const connection = await loadConnectionRecord(
    supabase,
    safeUserId,
    appConfig.environment,
  );
  if (!connection) {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  const refreshToken = await resolveRefreshToken(
    supabase,
    safeUserId,
    connection,
    credentials.clientSecret,
  );
  return buildServerConfig(appConfig, credentials, connection, refreshToken);
}

async function loadConnectionWithToken(
  supabase: SupabaseClient,
  userId: string,
  appConfig: EbayAppConfig,
) {
  const credentials = requireSellerClientSecret(appConfig);
  const connection = await loadConnectionRecord(supabase, userId, appConfig.environment);
  if (!connection) {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  const refreshToken = await resolveRefreshToken(
    supabase,
    userId,
    connection,
    credentials.clientSecret,
  );
  return {
    connection,
    refreshToken,
    credentials,
    serverConfig: buildServerConfig(appConfig, credentials, connection, refreshToken),
  };
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

const NOT_ELIGIBLE_MESSAGE =
  "Your eBay seller account is not set up for selling policies yet. Finish seller setup in eBay Seller Hub, then refresh eBay setup.";
const SCOPE_MESSAGE =
  "eBay did not allow access to your seller policies or locations. Reconnect your eBay account in Settings, then try again.";
const LOAD_ERROR_MESSAGE =
  "Could not load your eBay seller setup right now. Refresh setup in Settings to try again.";

type PolicyKind = "fulfillment" | "payment" | "return";

const POLICY_ENDPOINTS: ReadonlyArray<
  readonly [PolicyKind, string, string, "fulfillment" | "payment" | "returns"]
> = [
  ["fulfillment", "fulfillment_policy", "fulfillmentPolicies", "fulfillment"],
  ["payment", "payment_policy", "paymentPolicies", "payment"],
  ["return", "return_policy", "returnPolicies", "returns"],
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function trimString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function ebayErrorText(data: unknown): string {
  if (!isRecord(data)) return "";
  const errors = Array.isArray(data.errors) ? data.errors : [];
  const first = isRecord(errors[0]) ? errors[0] : data;
  return [first.errorId, first.code, first.message, first.longMessage, first.longmessage]
    .filter((part) => typeof part === "string" || typeof part === "number")
    .join(" ")
    .toLowerCase();
}

function isNotEligibleBusinessPolicy(status: number, data: unknown): boolean {
  if (status < 400) return false;
  const text = ebayErrorText(data);
  return (
    /\b20403\b/.test(text) ||
    (text.includes("business policy") && text.includes("not eligible"))
  );
}

function isScopeFailure(status: number, data: unknown): boolean {
  if (status === 401 || status === 403) return true;
  const text = ebayErrorText(data);
  return (
    text.includes("insufficient permission") ||
    text.includes("missing scope") ||
    text.includes("invalid scope")
  );
}

function hasSellingPolicyProgram(data: unknown): boolean {
  const container = isRecord(data) ? data : {};
  const list = Array.isArray(data)
    ? data
    : Array.isArray(container.programs)
      ? container.programs
      : Array.isArray(container.optedInPrograms)
        ? container.optedInPrograms
        : [];
  return list.some((item) => {
    if (typeof item === "string") {
      return item.toUpperCase().includes("SELLING_POLICY_MANAGEMENT");
    }
    if (!isRecord(item)) return false;
    const type =
      trimString(item.programType) ?? trimString(item.program) ?? trimString(item.name);
    if (!type || !type.toUpperCase().includes("SELLING_POLICY_MANAGEMENT")) {
      return false;
    }
    const status = (
      trimString(item.programStatus) ??
      trimString(item.status) ??
      trimString(item.state) ??
      ""
    ).toUpperCase();
    return !/PENDING|REQUESTED|ENROLLING|PROCESSING/.test(status);
  });
}

function shippingCostIsZero(cost: unknown): boolean {
  const value = isRecord(cost) ? cost.value : cost;
  const amount =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim().length > 0
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(amount) && amount <= 0;
}

function isFreeShippingPolicy(policy: Record<string, unknown>): boolean {
  if (policy.freeShipping === true) return true;
  const shippingOptions = Array.isArray(policy.shippingOptions)
    ? policy.shippingOptions
    : [];
  return shippingOptions.some((option) => {
    if (!isRecord(option)) return false;
    if ((trimString(option.optionType) ?? "").toUpperCase().includes("INTERNATIONAL")) {
      return false;
    }
    if (isRecord(option.shippingCost) && shippingCostIsZero(option.shippingCost)) {
      return true;
    }
    const services = Array.isArray(option.shippingServices)
      ? option.shippingServices
      : [];
    return services.some(
      (service) =>
        isRecord(service) &&
        (service.freeShipping === true || shippingCostIsZero(service.shippingCost)),
    );
  });
}

function parsePolicyOption(raw: unknown, type: PolicyKind): EbayPolicyOption | null {
  if (!isRecord(raw)) return null;
  const idKey =
    type === "fulfillment"
      ? "fulfillmentPolicyId"
      : type === "payment"
        ? "paymentPolicyId"
        : "returnPolicyId";
  const id = trimString(raw[idKey]) ?? trimString(raw.policyId) ?? trimString(raw.id);
  if (!id) return null;
  if (Array.isArray(raw.categoryTypes)) {
    const names = raw.categoryTypes
      .map((entry) =>
        typeof entry === "string"
          ? entry
          : isRecord(entry)
            ? (trimString(entry.name) ??
              trimString(entry.categoryType) ??
              trimString(entry.type))
            : null,
      )
      .filter((name): name is string => Boolean(name));
    if (
      names.length > 0 &&
      !names.some((name) => name.toUpperCase() === "ALL_EXCLUDING_MOTORS_VEHICLES")
    ) {
      return null;
    }
  }
  const option: EbayPolicyOption = { id, name: trimString(raw.name) ?? id };
  if (type === "fulfillment") option.freeShipping = isFreeShippingPolicy(raw);
  return option;
}

function extractPolicyOptions(
  data: unknown,
  type: PolicyKind,
  keys: string[],
): EbayPolicyOption[] {
  if (!isRecord(data)) return [];
  const list = keys
    .map((key) => data[key])
    .find((value): value is unknown[] => Array.isArray(value));
  if (!list) return [];
  return list
    .map((raw) => parsePolicyOption(raw, type))
    .filter((option): option is EbayPolicyOption => option !== null);
}

function parseLocations(data: unknown): EbayLocationOption[] {
  if (!isRecord(data) || !Array.isArray(data.locations)) return [];
  const seen = new Set<string>();
  const options: EbayLocationOption[] = [];
  for (const raw of data.locations) {
    if (!isRecord(raw)) continue;
    const key = trimString(raw.merchantLocationKey);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    options.push({ key, name: trimString(raw.name) ?? key });
  }
  return options;
}

function selectionFromRecord(record: EbayConnectionRecord): SelectionState {
  return {
    fulfillmentPolicyId: record.fulfillmentPolicyId,
    freeShippingFulfillmentPolicyId: record.freeShippingFulfillmentPolicyId,
    paymentPolicyId: record.paymentPolicyId,
    returnPolicyId: record.returnPolicyId,
    merchantLocationKey: record.merchantLocationKey,
    merchantLocationName: record.merchantLocationName,
  };
}

function pickDefaultOption<T>(
  options: T[],
  existingId: string | null,
  getId: (option: T) => string,
  getName: (option: T) => string,
): T | null {
  const existing = existingId
    ? options.find((option) => getId(option) === existingId)
    : undefined;
  return (
    existing ??
    options.find((option) => getName(option).toLowerCase().includes("default")) ??
    options[0] ??
    null
  );
}

function selectPolicyDefaults(
  existing: SelectionState,
  fulfillment: EbayPolicyOption[],
  payment: EbayPolicyOption[],
  returns: EbayPolicyOption[],
): Pick<
  SelectionState,
  | "fulfillmentPolicyId"
  | "freeShippingFulfillmentPolicyId"
  | "paymentPolicyId"
  | "returnPolicyId"
> {
  const selectedPayment = pickDefaultOption(
    payment,
    existing.paymentPolicyId,
    (option) => option.id,
    (option) => option.name,
  );
  const selectedReturn = pickDefaultOption(
    returns,
    existing.returnPolicyId,
    (option) => option.id,
    (option) => option.name,
  );
  const preservedFulfillment =
    fulfillment.find((option) => option.id === existing.fulfillmentPolicyId) ?? null;
  const nonFree = fulfillment.filter((option) => !option.freeShipping);
  const selectedFulfillment =
    preservedFulfillment ??
    pickDefaultOption(
      nonFree.length > 0 ? nonFree : fulfillment,
      null,
      (option) => option.id,
      (option) => option.name,
    );
  const freePolicies = fulfillment.filter((option) => option.freeShipping);
  const selectedFree =
    freePolicies.find(
      (option) => option.id === existing.freeShippingFulfillmentPolicyId,
    ) ??
    freePolicies[0] ??
    null;
  return {
    fulfillmentPolicyId: selectedFulfillment?.id ?? null,
    freeShippingFulfillmentPolicyId: selectedFree?.id ?? null,
    paymentPolicyId: selectedPayment?.id ?? null,
    returnPolicyId: selectedReturn?.id ?? null,
  };
}

function selectLocation(
  existing: SelectionState,
  locations: EbayLocationOption[],
): Pick<SelectionState, "merchantLocationKey" | "merchantLocationName"> {
  const chosen =
    (existing.merchantLocationKey
      ? locations.find((location) => location.key === existing.merchantLocationKey)
      : undefined) ??
    locations.find((location) => location.name.toLowerCase().includes("default")) ??
    locations[0] ??
    null;
  return {
    merchantLocationKey: chosen?.key ?? null,
    merchantLocationName: chosen?.name ?? null,
  };
}

function hasCompleteSelection(
  record: Pick<
    EbayConnectionRecord,
    "fulfillmentPolicyId" | "paymentPolicyId" | "returnPolicyId" | "merchantLocationKey"
  >,
): boolean {
  return Boolean(
    record.fulfillmentPolicyId &&
    record.paymentPolicyId &&
    record.returnPolicyId &&
    record.merchantLocationKey,
  );
}

function missingFieldsOf(
  record: Pick<
    EbayConnectionRecord,
    "fulfillmentPolicyId" | "paymentPolicyId" | "returnPolicyId" | "merchantLocationKey"
  >,
): EbayConnectionMissingField[] {
  const missing: EbayConnectionMissingField[] = [];
  if (!record.fulfillmentPolicyId) missing.push("fulfillmentPolicyId");
  if (!record.paymentPolicyId) missing.push("paymentPolicyId");
  if (!record.returnPolicyId) missing.push("returnPolicyId");
  if (!record.merchantLocationKey) missing.push("merchantLocationKey");
  return missing;
}

function discoveryResult(
  record: EbayConnectionRecord,
  lists: Partial<{
    fulfillment: EbayPolicyOption[];
    payment: EbayPolicyOption[];
    returns: EbayPolicyOption[];
    locations: EbayLocationOption[];
  }>,
  message: string | null,
): EbayConnectionDiscoveryResult {
  return {
    connection: toEbayConnectionSummary(record),
    fulfillmentPolicies: lists.fulfillment ?? [],
    paymentPolicies: lists.payment ?? [],
    returnPolicies: lists.returns ?? [],
    locations: lists.locations ?? [],
    missingFields: missingFieldsOf(record),
    message,
  };
}

async function ebayGet(
  config: EbayApiTarget,
  accessToken: string,
  path: string,
): Promise<{ status: number; data: unknown } | null> {
  try {
    const response = await ebayFetchWithToken(config, accessToken, {
      method: "GET",
      path,
    });
    return { status: response.status, data: response.data };
  } catch {
    return null;
  }
}

async function persistDiscovery(args: {
  supabase: SupabaseClient;
  userId: string;
  environment: EbayConnectionEnvironment;
  status: EbayConnectionStatus;
  selections?: SelectionState;
  lists?: Parameters<typeof discoveryResult>[1];
  message: string | null;
}): Promise<EbayConnectionDiscoveryResult> {
  const updated = await updateConnectionRow(
    args.supabase,
    args.userId,
    args.environment,
    {
      status: args.status,
      ...(args.selections ?? {}),
    },
  );
  if (!updated) throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  return discoveryResult(updated, args.lists ?? {}, args.message);
}

async function failDiscovery(
  supabase: SupabaseClient,
  userId: string,
  environment: EbayConnectionEnvironment,
  message: string,
): Promise<EbayConnectionDiscoveryResult> {
  return persistDiscovery({
    supabase,
    userId,
    environment,
    status: "needs_setup",
    message,
  });
}

function discoveryFailureMessage(status: number, data: unknown): string {
  if (isNotEligibleBusinessPolicy(status, data)) return NOT_ELIGIBLE_MESSAGE;
  if (isScopeFailure(status, data)) return SCOPE_MESSAGE;
  return LOAD_ERROR_MESSAGE;
}

async function discoverConnectionSetup(input: {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
  connection: EbayConnectionRecord;
  refreshToken: string;
  accessToken?: string;
}): Promise<EbayConnectionDiscoveryResult> {
  const { supabase, userId, appConfig, connection, refreshToken } = input;
  const environment = appConfig.environment;
  const serverConfig = buildServerConfig(
    appConfig,
    requireSellerClientSecret(appConfig),
    connection,
    refreshToken,
  );
  const fail = (message: string) => failDiscovery(supabase, userId, environment, message);

  let accessToken = input.accessToken ?? null;
  if (!accessToken) {
    try {
      accessToken = await getEbayUserAccessToken(serverConfig, refreshToken);
    } catch (error) {
      if (error instanceof EbayReconnectRequiredError) {
        await markEbayReconnectRequiredBestEffort(supabase, userId, environment);
        throw error;
      }
      return fail(LOAD_ERROR_MESSAGE);
    }
  }

  const programs = await ebayGet(
    serverConfig,
    accessToken,
    "/sell/account/v1/program/get_opted_in_programs",
  );
  if (!programs) return fail(LOAD_ERROR_MESSAGE);
  if (programs.status < 200 || programs.status >= 300) {
    return fail(discoveryFailureMessage(programs.status, programs.data));
  }
  if (!hasSellingPolicyProgram(programs.data)) return fail(NOT_ELIGIBLE_MESSAGE);

  const query = `marketplace_id=${encodeURIComponent(appConfig.marketplaceId)}`;
  const lists: {
    fulfillment: EbayPolicyOption[];
    payment: EbayPolicyOption[];
    returns: EbayPolicyOption[];
  } = { fulfillment: [], payment: [], returns: [] };
  for (const [type, path, key, listKey] of POLICY_ENDPOINTS) {
    const result = await ebayGet(
      serverConfig,
      accessToken,
      `/sell/account/v1/${path}?${query}`,
    );
    if (!result) return fail(LOAD_ERROR_MESSAGE);
    if (result.status < 200 || result.status >= 300) {
      return fail(discoveryFailureMessage(result.status, result.data));
    }
    lists[listKey] = extractPolicyOptions(result.data, type, [key, "policies"]);
  }

  const existing = selectionFromRecord(connection);
  const policySelections = selectPolicyDefaults(
    existing,
    lists.fulfillment,
    lists.payment,
    lists.returns,
  );
  const locationRes = await ebayGet(
    serverConfig,
    accessToken,
    "/sell/inventory/v1/location?limit=100&offset=0",
  );
  const locations = !locationRes
    ? null
    : locationRes.status === 404
      ? []
      : locationRes.status >= 200 && locationRes.status < 300
        ? parseLocations(locationRes.data)
        : null;
  if (!locations) {
    const message =
      locationRes && isScopeFailure(locationRes.status, locationRes.data)
        ? SCOPE_MESSAGE
        : LOAD_ERROR_MESSAGE;
    return persistDiscovery({
      supabase,
      userId,
      environment,
      status: "needs_setup",
      selections: {
        ...policySelections,
        merchantLocationKey: existing.merchantLocationKey,
        merchantLocationName: existing.merchantLocationName,
      },
      lists,
      message,
    });
  }

  const selections: SelectionState = {
    ...policySelections,
    ...selectLocation(existing, locations),
  };
  return persistDiscovery({
    supabase,
    userId,
    environment,
    status: hasCompleteSelection(selections) ? "connected" : "needs_setup",
    selections,
    lists: { ...lists, locations },
    message: null,
  });
}

// ---------------------------------------------------------------------------
// Connection service operations
// ---------------------------------------------------------------------------

type CompleteEbayOAuthConnectionInput = {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
  code: string;
};

/**
 * Completes in-app eBay OAuth: exchanges the code, verifies the seller, saves
 * the encrypted refresh token, then runs discovery without ever losing the token.
 */
export async function completeEbayOAuthConnection(
  input: CompleteEbayOAuthConnectionInput,
): Promise<EbayConnectionDiscoveryResult> {
  const { supabase, userId, appConfig, code } = input;
  const { clientSecret } = requireSellerClientSecret(appConfig);
  const token = await exchangeEbayAuthorizationCode(appConfig, code);

  let identity: { ebayUserId: string; ebayUsername: string | null };
  try {
    identity = await getEbayUserIdentity(
      {
        environment: appConfig.environment,
        marketplaceId: appConfig.marketplaceId,
        tradingCompatibilityLevel: appConfig.tradingCompatibilityLevel,
        clientSecret,
      },
      token.accessToken,
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new ProviderRequestError(
      "Could not verify your eBay seller account. Try connecting again.",
      502,
      error,
    );
  }

  const saved = await upsertConnection(supabase, {
    userId,
    environment: appConfig.environment,
    ebayUserId: identity.ebayUserId,
    ebayUsername: identity.ebayUsername,
    refreshTokenEncrypted: encryptEbayRefreshToken(token.refreshToken, {
      userId,
      environment: appConfig.environment,
      clientSecret,
    }),
  });

  try {
    return await discoverConnectionSetup({
      supabase,
      userId,
      appConfig,
      connection: saved,
      refreshToken: token.refreshToken,
      accessToken: token.accessToken,
    });
  } catch {
    return discoveryResult(saved, {}, LOAD_ERROR_MESSAGE);
  }
}

export async function refreshEbayConnectionSetup(input: {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
}): Promise<EbayConnectionDiscoveryResult> {
  const { supabase, userId, appConfig } = input;
  const { connection, refreshToken } = await loadConnectionWithToken(
    supabase,
    userId,
    appConfig,
  );
  return discoverConnectionSetup({
    supabase,
    userId,
    appConfig,
    connection,
    refreshToken,
  });
}

type CreateEbayMerchantLocationAddress = {
  name?: string | null;
  merchantLocationKey?: string | null;
  phone: string;
  addressLine1: string;
  addressLine2?: string | null;
  city: string;
  stateOrProvince: string;
  postalCode: string;
  country: string;
};

function requiredLocationField(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${label} is required.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${label} is too long.`);
  }
  return trimmed;
}

function normalizeComparable(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function existingLocationMatches(
  data: unknown,
  expected: {
    name: string;
    address: {
      addressLine1: string;
      addressLine2: string | null;
      city: string;
      stateOrProvince: string;
      postalCode: string;
      country: string;
    };
  },
): boolean {
  if (!isRecord(data)) return false;
  if (normalizeComparable(data.name) !== normalizeComparable(expected.name)) {
    return false;
  }
  const location = isRecord(data.location) ? data.location : null;
  const address = location && isRecord(location.address) ? location.address : null;
  if (!address) return false;
  return (
    normalizeComparable(address.addressLine1) ===
      normalizeComparable(expected.address.addressLine1) &&
    normalizeComparable(address.addressLine2) ===
      normalizeComparable(expected.address.addressLine2) &&
    normalizeComparable(address.city) === normalizeComparable(expected.address.city) &&
    normalizeComparable(address.stateOrProvince) ===
      normalizeComparable(expected.address.stateOrProvince) &&
    normalizeComparable(address.postalCode) ===
      normalizeComparable(expected.address.postalCode) &&
    normalizeComparable(address.country) === normalizeComparable(expected.address.country)
  );
}

/** Creates (or verifies an existing) eBay inventory location and refreshes discovery. */
export async function createEbayMerchantLocation(input: {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
  address: CreateEbayMerchantLocationAddress;
}): Promise<EbayConnectionDiscoveryResult> {
  const { supabase, userId, appConfig, address } = input;
  if (!address || typeof address !== "object") {
    throw new ValidationError("Merchant location details are required.");
  }
  const name =
    optionalStringField(address.name, "Location name", 256) ?? "FlipKit Warehouse";
  const phone = requiredLocationField(address.phone, "Phone number", 40);
  const addressLine1 = requiredLocationField(address.addressLine1, "Address line 1", 180);
  const addressLine2 = optionalStringField(address.addressLine2, "Address line 2", 180);
  const city = requiredLocationField(address.city, "City", 128);
  const stateOrProvince = requiredLocationField(
    address.stateOrProvince,
    "State or province",
    128,
  );
  const postalCode = requiredLocationField(address.postalCode, "Postal code", 32);
  const country = requiredLocationField(address.country, "Country", 64).toUpperCase();
  const providedKey = optionalStringField(
    address.merchantLocationKey,
    "Merchant location key",
    36,
  );
  let key: string;
  if (providedKey) {
    if (!/^[A-Za-z0-9_-]{1,36}$/.test(providedKey)) {
      throw new ValidationError(
        "Merchant location key must be 1–36 characters using letters, numbers, hyphens, or underscores.",
      );
    }
    key = providedKey;
  } else {
    key = `flipkit-${randomBytes(12).toString("hex")}`;
  }

  const { credentials, connection, refreshToken, serverConfig } =
    await loadConnectionWithToken(supabase, userId, appConfig);
  const normalizedAddress = {
    addressLine1,
    addressLine2,
    city,
    stateOrProvince,
    postalCode,
    country,
  };
  const payload = {
    name,
    merchantLocationStatus: "ENABLED",
    locationTypes: ["WAREHOUSE"],
    phone,
    location: {
      address: {
        addressLine1,
        ...(addressLine2 ? { addressLine2 } : {}),
        city,
        stateOrProvince,
        postalCode,
        country,
      },
    },
  };

  let accessToken: string;
  try {
    accessToken = await getEbayUserAccessToken(serverConfig, refreshToken);
  } catch (error) {
    if (error instanceof EbayReconnectRequiredError) {
      await markEbayReconnectRequiredBestEffort(supabase, userId, appConfig.environment);
    }
    throw error;
  }

  const locationPath = `/sell/inventory/v1/location/${encodeURIComponent(key)}`;
  const createResult = await ebayFetchWithToken(serverConfig, accessToken, {
    method: "POST",
    path: locationPath,
    body: payload,
  });
  let savedName = name;
  if (createResult.status >= 200 && createResult.status < 300) {
    // Created successfully.
  } else if (createResult.status === 409) {
    const existingResult = await ebayFetchWithToken(serverConfig, accessToken, {
      method: "GET",
      path: locationPath,
    });
    if (
      existingResult.status >= 200 &&
      existingResult.status < 300 &&
      existingLocationMatches(existingResult.data, {
        name,
        address: normalizedAddress,
      })
    ) {
      const existingName = (existingResult.data as { name?: unknown }).name;
      savedName =
        typeof existingName === "string" && existingName.trim()
          ? existingName.trim()
          : name;
    } else {
      throw new AppError(
        "An eBay inventory location with this key already exists. Choose a different location name or key.",
        { code: "EBAY_LOCATION_CONFLICT", status: 409 },
      );
    }
  } else {
    throw ebayApiError(
      "location creation",
      createResult.status,
      createResult.data,
      createResult.retryAfter,
      [credentials.clientSecret, refreshToken, accessToken],
    );
  }

  const updated = await updateConnectionRow(supabase, userId, appConfig.environment, {
    merchantLocationKey: key,
    merchantLocationName: savedName,
    status: hasCompleteSelection(connection) ? "connected" : "needs_setup",
  });
  if (!updated) {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  return discoverConnectionSetup({
    supabase,
    userId,
    appConfig,
    connection: updated,
    refreshToken,
    accessToken,
  });
}

/** Applies validated policy/location selections and recomputes setup status. */
export async function saveEbayConnectionSelections(input: {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
  patch: EbayConnectionSetupPatch;
}): Promise<EbayConnectionSummary> {
  const { supabase, userId, appConfig } = input;
  requireAppEnvironment(appConfig);
  const connection = await loadConnectionRecord(supabase, userId, appConfig.environment);
  if (!connection || connection.status === "disconnected") {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }

  const rawPatch: Record<string, unknown> =
    input.patch && typeof input.patch === "object"
      ? (input.patch as Record<string, unknown>)
      : {};
  const update: Partial<SelectionState> & { status?: EbayConnectionStatus } = {};
  const next = selectionFromRecord(connection);
  for (const { field, label, maxLength } of SELECTION_FIELDS) {
    if (
      !Object.prototype.hasOwnProperty.call(rawPatch, field) ||
      rawPatch[field] === undefined
    ) {
      continue;
    }
    const value = optionalStringField(rawPatch[field], label, maxLength);
    update[field] = value;
    next[field] = value;
    if (
      field === "merchantLocationKey" &&
      (!Object.prototype.hasOwnProperty.call(rawPatch, "merchantLocationName") ||
        rawPatch.merchantLocationName === undefined)
    ) {
      const locationName =
        value && value === connection.merchantLocationKey
          ? connection.merchantLocationName
          : null;
      update.merchantLocationName = locationName;
      next.merchantLocationName = locationName;
    }
  }
  update.status =
    connection.status === "reconnect_required"
      ? "reconnect_required"
      : hasCompleteSelection(next)
        ? "connected"
        : "needs_setup";
  const updated = await updateConnectionRow(
    supabase,
    userId,
    appConfig.environment,
    update,
  );
  if (!updated) {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  return toEbayConnectionSummary(updated);
}
