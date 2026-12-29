import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionEnvironment,
  EbayConnectionMissingField,
  EbayConnectionSetupPatch,
  EbayConnectionSummary,
} from "./connection-types";

export const EBAY_OAUTH_START_HREF = "/api/ebay/oauth/start?next=/settings";
export const EBAY_BUSINESS_POLICIES_URL = "https://www.ebay.com/bp/manage";
export const EBAY_BUSINESS_POLICIES_OPT_IN_URL = "https://www.ebay.com/bp/policyoptin";

export type EbayConnectionInfo = {
  environment: EbayConnectionEnvironment | null;
  appConfigured: boolean;
  appIssue: string | null;
  missingEnvVars: string[];
  connection: EbayConnectionSummary | null;
  legacy: boolean;
  setupComplete: boolean;
};

export type EbayConnectionSetupResult = {
  connection: EbayConnectionSummary;
  setupComplete: boolean;
};

export type EbayConnectionDisconnectResult = {
  disconnected: true;
  connection: EbayConnectionSummary | null;
};

export type EbayConnectionLocationInput = {
  name?: string;
  merchantLocationKey?: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  stateOrProvince: string;
  postalCode: string;
  country: string;
};

export class EbayConnectionRequestError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = "EbayConnectionRequestError";
    this.status = status;
    this.code = code;
  }
}

async function requestConnectionJson<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new EbayConnectionRequestError(
      "FlipKit's server could not be reached. Check your connection and try again.",
      0,
    );
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error =
      payload && typeof payload === "object" && "error" in payload
        ? (payload as { error?: { message?: unknown; code?: unknown } }).error
        : undefined;
    if (response.status === 401) {
      throw new EbayConnectionRequestError(
        "Your session has expired. Sign in again to continue.",
        401,
        "UNAUTHORIZED",
      );
    }
    throw new EbayConnectionRequestError(
      typeof error?.message === "string" && error.message
        ? error.message
        : `Request failed (${response.status}).`,
      response.status,
      typeof error?.code === "string" ? error.code : null,
    );
  }

  if (payload === null || typeof payload !== "object") {
    throw new EbayConnectionRequestError(
      "FlipKit returned an unexpected response. Please try again.",
      response.status,
    );
  }
  return payload as T;
}

export async function getEbayConnection(): Promise<EbayConnectionInfo> {
  return requestConnectionJson<EbayConnectionInfo>("GET", "/api/ebay/connection");
}

export async function discoverEbayConnection(): Promise<EbayConnectionDiscoveryResult> {
  return requestConnectionJson<EbayConnectionDiscoveryResult>(
    "POST",
    "/api/ebay/connection/discover",
    {},
  );
}

export async function updateEbayConnection(
  patch: EbayConnectionSetupPatch,
): Promise<EbayConnectionSetupResult> {
  return requestConnectionJson<EbayConnectionSetupResult>(
    "PATCH",
    "/api/ebay/connection",
    patch,
  );
}

export async function createEbayMerchantLocation(
  input: EbayConnectionLocationInput,
): Promise<EbayConnectionDiscoveryResult> {
  return requestConnectionJson<EbayConnectionDiscoveryResult>(
    "POST",
    "/api/ebay/connection/location",
    input,
  );
}

export async function disconnectEbayConnection(): Promise<EbayConnectionDisconnectResult> {
  return requestConnectionJson<EbayConnectionDisconnectResult>(
    "DELETE",
    "/api/ebay/connection",
  );
}

const EBAY_REQUIRED_SETUP_FIELDS = [
  "fulfillmentPolicyId",
  "paymentPolicyId",
  "returnPolicyId",
  "merchantLocationKey",
] as const satisfies readonly EbayConnectionMissingField[];

function hasText(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function missingEbaySetupFields(
  summary: EbayConnectionSummary | null,
): EbayConnectionMissingField[] {
  if (!summary) return [...EBAY_REQUIRED_SETUP_FIELDS];
  return EBAY_REQUIRED_SETUP_FIELDS.filter((field) => !hasText(summary[field]));
}

export function isEbayConnectionSetupComplete(
  summary: EbayConnectionSummary | null,
): boolean {
  return summary?.status === "connected" && missingEbaySetupFields(summary).length === 0;
}

/**
 * True when a connected-ish seller still needs policy or location discovery to
 * finish setup (pending opt-in, needs setup, or missing required selections).
 */
export function needsEbayConnectionSetupDiscovery(
  summary: EbayConnectionSummary | null,
): boolean {
  if (!summary) return false;
  if (summary.status === "disconnected" || summary.status === "reconnect_required") {
    return false;
  }
  return !isEbayConnectionSetupComplete(summary);
}
