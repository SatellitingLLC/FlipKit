import "server-only";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { missingEbayAppEnvVars, type EbayAppConfig } from "@/lib/config/server";
import type { EbayConnectionSetupPatch } from "@/features/ebay/connection-types";
import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionSummary,
} from "@/features/ebay/connection-types";
import {
  AppError,
  EBAY_NOT_CONNECTED_SETTINGS_MESSAGE,
  EBAY_RECONNECT_REQUIRED_SETTINGS_MESSAGE,
  EbayNotConnectedError,
  EbayReconnectRequiredError,
  ProviderNotConfiguredError,
  ProviderRequestError,
  ValidationError,
} from "@/lib/errors";
import {
  EBAY_OAUTH_SCOPES,
  ebayApiError,
  ebayFetchWithToken,
  getEbayUserAccessToken,
} from "./client";
import {
  buildEbayConnectionServerConfig,
  createEbayConnectionDiscoveryFallback,
  discoverEbayConnectionSetup,
} from "./connection-discovery";
import { encryptEbayRefreshToken } from "./connection-crypto";
import {
  getEbayConnection,
  markEbayConnectionReconnectRequiredBestEffort,
  resolveEbayConnectionRefreshToken,
  toEbayConnectionSummary,
  updateEbayConnectionSetup,
  upsertConnectedEbayConnection,
  type EbayConnectionRecord,
  type EbayConnectionSetupUpdate,
} from "./connection-store";
import { exchangeEbayAuthorizationCode } from "./oauth";
import { getEbayUserIdentity, type EbaySellerIdentity } from "./trading-client";

function requireAppEnvironment(appConfig: EbayAppConfig): void {
  if (!appConfig.environmentConfigured) {
    throw new ProviderNotConfiguredError(
      `eBay seller connection is not configured. ${appConfig.environmentIssue ?? "EBAY_API_ENV is required and must be sandbox or production."}`,
    );
  }
}

function requireSellerClientSecret(appConfig: EbayAppConfig): string {
  requireAppEnvironment(appConfig);
  if (!appConfig.clientId || !appConfig.clientSecret) {
    const missing = missingEbayAppEnvVars(appConfig);
    throw new ProviderNotConfiguredError(
      `eBay seller connection is not configured for the ${appConfig.environment} environment. Add the missing server settings: ${missing.join(", ")}.`,
    );
  }
  return appConfig.clientSecret;
}

async function loadConnectionAndToken(
  supabase: SupabaseClient,
  userId: string,
  appConfig: EbayAppConfig,
  clientSecret: string,
): Promise<{ connection: EbayConnectionRecord; refreshToken: string }> {
  const connection = await getEbayConnection(supabase, userId, appConfig.environment);
  if (!connection) {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  const refreshToken = await resolveEbayConnectionRefreshToken(
    supabase,
    userId,
    appConfig.environment,
    connection,
    clientSecret,
  );
  return { connection, refreshToken };
}

export type CompleteEbayOAuthConnectionInput = {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
  code: string;
  /** Optional override used during token exchange; defaults to the app RuName. */
  redirectUri?: string;
};

export type CompleteEbayOAuthConnectionResult = {
  summary: EbayConnectionSummary;
  discovery: EbayConnectionDiscoveryResult;
};

/**
 * Completes in-app eBay OAuth: exchanges the authorization code, verifies the
 * seller via Trading GetUser, encrypts and saves the refresh token, then runs
 * discovery best-effort so a saved connection is never discarded.
 */
export async function completeEbayOAuthConnection(
  input: CompleteEbayOAuthConnectionInput,
): Promise<CompleteEbayOAuthConnectionResult> {
  const { supabase, userId, appConfig } = input;
  const clientSecret = requireSellerClientSecret(appConfig);
  const token = await exchangeEbayAuthorizationCode(
    appConfig,
    input.code,
    input.redirectUri,
  );

  let identity: EbaySellerIdentity;
  try {
    identity = await getEbayUserIdentity(
      {
        environment: appConfig.environment,
        marketplaceId: appConfig.marketplaceId,
        tradingCompatibilityLevel: appConfig.tradingCompatibilityLevel,
        clientSecret,
        refreshToken: null,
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

  const refreshTokenEncrypted = encryptEbayRefreshToken(token.refreshToken, {
    userId,
    environment: appConfig.environment,
    clientSecret,
  });
  const refreshTokenExpiresAt = token.refreshTokenExpiresIn
    ? new Date(Date.now() + token.refreshTokenExpiresIn * 1000).toISOString()
    : null;
  const saved = await upsertConnectedEbayConnection(supabase, {
    userId,
    environment: appConfig.environment,
    status: "needs_setup",
    ebayUserId: identity.ebayUserId,
    ebayUsername: identity.ebayUsername,
    refreshTokenEncrypted,
    refreshTokenExpiresAt,
    scopes: EBAY_OAUTH_SCOPES,
  });

  let discovery: EbayConnectionDiscoveryResult;
  try {
    discovery = await discoverEbayConnectionSetup({
      supabase,
      userId,
      appConfig,
      connection: saved,
      refreshToken: token.refreshToken,
      accessToken: token.accessToken,
    });
  } catch (error) {
    if (error instanceof EbayReconnectRequiredError) throw error;
    discovery = createEbayConnectionDiscoveryFallback(saved, {
      status: saved.status,
      setupMessage:
        "Could not load your eBay seller setup right now. Refresh setup in Settings to try again.",
    });
  }

  return { summary: discovery.summary, discovery };
}

export type RefreshEbayConnectionSetupInput = {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
};

/** Reloads the stored connection and refreshes policy/location discovery. */
export async function refreshEbayConnectionSetup(
  input: RefreshEbayConnectionSetupInput,
): Promise<EbayConnectionDiscoveryResult> {
  const { supabase, userId, appConfig } = input;
  const clientSecret = requireSellerClientSecret(appConfig);
  const { connection, refreshToken } = await loadConnectionAndToken(
    supabase,
    userId,
    appConfig,
    clientSecret,
  );
  return discoverEbayConnectionSetup({
    supabase,
    userId,
    appConfig,
    connection,
    refreshToken,
  });
}

export type CreateEbayMerchantLocationAddress = {
  /** Optional location name; defaults to "FlipKit Warehouse". */
  name?: string | null;
  /** Optional custom key; defaults to a generated `flipkit-...` key. */
  merchantLocationKey?: string | null;
  phone: string;
  addressLine1: string;
  addressLine2?: string | null;
  city: string;
  stateOrProvince: string;
  postalCode: string;
  country: string;
};

export type CreateEbayMerchantLocationInput = {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
  address: CreateEbayMerchantLocationAddress;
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

function optionalStringField(
  value: unknown,
  label: string,
  maxLength: number,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new ValidationError(`${label} is invalid.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${label} is too long.`);
  }
  return trimmed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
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

/**
 * Creates (or safely verifies an existing) eBay inventory location, saves it on
 * the connection, and returns refreshed discovery state.
 */
export async function createEbayMerchantLocation(
  input: CreateEbayMerchantLocationInput,
): Promise<EbayConnectionDiscoveryResult> {
  const { supabase, userId, appConfig, address } = input;
  const clientSecret = requireSellerClientSecret(appConfig);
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

  const { connection, refreshToken } = await loadConnectionAndToken(
    supabase,
    userId,
    appConfig,
    clientSecret,
  );
  const serverConfig = buildEbayConnectionServerConfig(
    appConfig,
    connection,
    refreshToken,
  );
  let accessToken: string;
  try {
    accessToken = await getEbayUserAccessToken(serverConfig, refreshToken);
  } catch (error) {
    if (error instanceof EbayReconnectRequiredError) {
      await markEbayConnectionReconnectRequiredBestEffort(
        supabase,
        userId,
        appConfig.environment,
      );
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
      [clientSecret, refreshToken, accessToken],
    );
  }

  const hasPolicies = Boolean(
    connection.fulfillmentPolicyId &&
    connection.paymentPolicyId &&
    connection.returnPolicyId,
  );
  const nextStatus: EbayConnectionRecord["status"] =
    connection.status === "pending_opt_in"
      ? "pending_opt_in"
      : hasPolicies
        ? "connected"
        : "needs_setup";
  const updated = await updateEbayConnectionSetup(
    supabase,
    userId,
    appConfig.environment,
    {
      merchantLocationKey: key,
      merchantLocationName: savedName,
      status: nextStatus,
    },
  );
  if (!updated) {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  return refreshEbayConnectionSetup({ supabase, userId, appConfig });
}

export type SaveEbayConnectionSelectionsInput = {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
  patch: EbayConnectionSetupPatch;
};

function hasOwnDefined(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined;
}

type SelectionField = keyof Pick<
  EbayConnectionSetupUpdate,
  | "fulfillmentPolicyId"
  | "freeShippingFulfillmentPolicyId"
  | "paymentPolicyId"
  | "returnPolicyId"
  | "merchantLocationKey"
  | "merchantLocationName"
>;

const SELECTION_PATCH_FIELDS: ReadonlyArray<{
  field: SelectionField;
  label: string;
  maxLength: number;
}> = [
  {
    field: "fulfillmentPolicyId",
    label: "Fulfillment policy selection",
    maxLength: 128,
  },
  {
    field: "freeShippingFulfillmentPolicyId",
    label: "Free shipping policy selection",
    maxLength: 128,
  },
  {
    field: "paymentPolicyId",
    label: "Payment policy selection",
    maxLength: 128,
  },
  {
    field: "returnPolicyId",
    label: "Return policy selection",
    maxLength: 128,
  },
  {
    field: "merchantLocationKey",
    label: "Merchant location selection",
    maxLength: 128,
  },
  {
    field: "merchantLocationName",
    label: "Merchant location name",
    maxLength: 256,
  },
];

/**
 * Applies whitelisted policy/location selections, recomputes setup status, and
 * returns the updated client-safe summary.
 */
export async function saveEbayConnectionSelections(
  input: SaveEbayConnectionSelectionsInput,
): Promise<EbayConnectionSummary> {
  const { supabase, userId, appConfig } = input;
  requireAppEnvironment(appConfig);
  const connection = await getEbayConnection(supabase, userId, appConfig.environment);
  if (!connection || connection.status === "disconnected") {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  if (connection.status === "reconnect_required") {
    throw new EbayReconnectRequiredError(EBAY_RECONNECT_REQUIRED_SETTINGS_MESSAGE);
  }

  const rawPatch =
    input.patch && typeof input.patch === "object"
      ? (input.patch as Record<string, unknown>)
      : {};
  const update: EbayConnectionSetupUpdate = {};
  const next: Record<SelectionField, string | null> = {
    fulfillmentPolicyId: connection.fulfillmentPolicyId,
    freeShippingFulfillmentPolicyId: connection.freeShippingFulfillmentPolicyId,
    paymentPolicyId: connection.paymentPolicyId,
    returnPolicyId: connection.returnPolicyId,
    merchantLocationKey: connection.merchantLocationKey,
    merchantLocationName: connection.merchantLocationName,
  };

  for (const { field, label, maxLength } of SELECTION_PATCH_FIELDS) {
    if (!hasOwnDefined(rawPatch, field)) continue;
    const value = optionalStringField(rawPatch[field], label, maxLength);
    update[field] = value;
    next[field] = value;
    if (
      field === "merchantLocationKey" &&
      !hasOwnDefined(rawPatch, "merchantLocationName")
    ) {
      const name =
        value && value === connection.merchantLocationKey
          ? connection.merchantLocationName
          : null;
      update.merchantLocationName = name;
      next.merchantLocationName = name;
    }
  }

  const complete = Boolean(
    next.fulfillmentPolicyId &&
    next.paymentPolicyId &&
    next.returnPolicyId &&
    next.merchantLocationKey,
  );
  update.status =
    connection.status === "pending_opt_in"
      ? "pending_opt_in"
      : complete
        ? "connected"
        : "needs_setup";
  const updated = await updateEbayConnectionSetup(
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
